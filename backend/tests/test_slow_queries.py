"""Slow query detection, the threshold, and recording of queries stopped by the time limit. Real MySQL.

Test rows use database names starting with 'qlh_slow' (or SQL text containing 'qlh_hook') and are removed afterwards.
The slow-query threshold is a real setting, so every test restores the value the user had.
"""
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.config import settings
from app.database.meta import get_meta_engine
from app.main import app
from app.routes import analyze as analyze_route
from app.services import dashboard_service, history_service, history_store, query_executor, slow_query_service
from app.services.query_executor import QueryFailed
from app.services.settings_service import get_int_setting

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import init_meta  # noqa: E402

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
client = TestClient(app)
SESSION = SimpleNamespace(connection_id=None)
DB = "qlh_slow"
META = settings.meta_db_name
HEAVY = ("SELECT COUNT(*) FROM " + ", ".join(f"information_schema.COLUMNS c{i}" for i in range(6))
         + " WHERE 'qlh_hook_timeout' <> ''")


def creds():
    return {"host": settings.meta_db_host, "port": settings.meta_db_port, "username": settings.meta_db_user,
            "password": settings.meta_db_password, "database": META}


def row(query_id):
    with get_meta_engine().connect() as c:
        return c.execute(text("SELECT * FROM query_history WHERE query_id = :q"), {"q": query_id}).mappings().first()


@pytest.fixture(scope="module", autouse=True)
def tables():
    init_meta.main()


@pytest.fixture(autouse=True)
def isolate():
    original = get_int_setting("slow_threshold_ms", 500)

    def wipe():
        with get_meta_engine().begin() as c:
            c.execute(text("DELETE FROM query_history WHERE database_name LIKE 'qlh!_%' ESCAPE '!' OR query_text LIKE '%qlh!_hook%' ESCAPE '!'"))
    wipe()
    yield
    wipe()
    slow_query_service.set_threshold(original)  # the user's own threshold comes back


@pytest.fixture()
def token():
    t = client.post("/api/connections/connect", json=creds()).json()["session_token"]
    yield t
    client.post("/api/connections/disconnect", headers={"X-Session-Token": t})


def rec(sql, db=DB, **kw):
    return history_store.record(SESSION, db, sql, **kw)


def threshold(ms):
    r = client.put("/api/slow-queries/threshold", json={"threshold_ms": ms})
    assert r.status_code == 200, r.text
    return r.json()["threshold_ms"]


def slow(**params):
    r = client.get("/api/slow-queries", params={"database": DB, **params})
    assert r.status_code == 200, r.text
    return r.json()


def ids(body):
    return [i["query_id"] for i in body["items"]]


def add_optimization(query_id, title="A rewrite", status="PROPOSED"):
    with get_meta_engine().begin() as c:
        return int(c.execute(
            text("INSERT INTO optimization_history (query_id, kind, rule_code, original_sql, suggested_sql, explanation, status, details_json) "
                 "VALUES (:q, 'REWRITE', 'QLH', 'SELECT 1', 'SELECT 1', 'because', :s, :d)"),
            {"q": query_id, "s": status, "d": json.dumps({"title": title})}).lastrowid)


def add_benchmark(oid, verdict):
    with get_meta_engine().begin() as c:
        c.execute(text("INSERT INTO performance_metrics (optimization_id, runs, orig_avg_ms, opt_avg_ms, details_json) VALUES (:o, 5, 30.8, 156, :d)"),
                  {"o": oid, "d": json.dumps({"verdict": verdict})})


# --------------------------------------------------------------------------- threshold

def test_the_threshold_is_saved_and_used_immediately():
    assert threshold(123) == 123
    assert slow()["threshold_ms"] == 123
    assert slow_query_service.get_threshold() == 123
    assert threshold(1) == 1 and threshold(3_600_000) == 3_600_000  # both ends are allowed


@pytest.mark.parametrize("bad", [0, -5, 3_600_001, 1.5, 1.0, "abc", "5", None, True])
def test_a_bad_threshold_is_refused_and_the_old_one_stays(bad):
    threshold(250)
    r = client.put("/api/slow-queries/threshold", json={"threshold_ms": bad})
    assert r.status_code == 422
    assert slow()["threshold_ms"] == 250


def test_the_service_refuses_bad_values_even_when_called_directly():
    for bad in (0, -1, 3_600_001, 2.5, "5", True):
        with pytest.raises(ValueError):
            slow_query_service.set_threshold(bad)


def test_changing_the_threshold_only_writes_the_one_setting():
    with get_meta_engine().connect() as c:
        before = dict(c.execute(text("SELECT setting_key, setting_value FROM app_settings")).all())
    threshold(777)
    with get_meta_engine().connect() as c:
        after = dict(c.execute(text("SELECT setting_key, setting_value FROM app_settings")).all())
    assert after.pop("slow_threshold_ms") == "777"
    before.pop("slow_threshold_ms", None)
    assert after == before


# --------------------------------------------------------------------------- detection

def seed_times():
    return {
        "under": rec("SELECT 1 AS qlh_under", time_ms=99.9, source="RUN"),
        "exact": rec("SELECT 1 AS qlh_exact", time_ms=100.0, source="RUN"),
        "over": rec("SELECT 1 AS qlh_over", time_ms=100.1, source="EXPLAIN_ANALYZE"),
        "big": rec("SELECT 1 AS qlh_big", time_ms=4000.0, source="BENCHMARK"),
        "never": rec("SELECT 1 AS qlh_never"),
    }


def test_a_query_is_slow_only_when_strictly_above_the_threshold():
    s = seed_times()
    threshold(100)
    body = slow()
    assert set(ids(body)) == {s["over"], s["big"]}  # not 'exact', not 'under', and a never-run query has no time
    assert body["total"] == 2
    threshold(99)
    assert set(ids(slow())) == {s["under"], s["exact"], s["over"], s["big"]}  # 99.9 ms is above 99
    threshold(5000)
    assert slow()["total"] == 0 and slow()["items"] == []


def test_each_slow_query_shows_its_time_source_and_how_many_times_the_threshold_it_is():
    s = seed_times()
    threshold(1000)
    (item,) = slow()["items"]
    assert item["query_id"] == s["big"] and item["actual_time_ms"] == 4000.0
    assert item["actual_time_source"] == "BENCHMARK" and item["lower_bound"] is False
    assert item["times_threshold"] == 4.0 and item["executed_at"] is not None


def test_slowest_first_by_default_and_other_sorts_work():
    s = seed_times()
    threshold(50)
    assert ids(slow()) == [s["big"], s["over"], s["exact"], s["under"]]
    assert ids(slow(sort="actual_time_ms", order="asc")) == [s["under"], s["exact"], s["over"], s["big"]]
    assert set(ids(slow(sort="executed_at", order="desc"))) == set(s.values()) - {s["never"]}
    assert client.get("/api/slow-queries", params={"sort": "query_text"}).status_code == 400
    assert client.get("/api/slow-queries", params={"order": "up"}).status_code == 400


def test_paging_and_database_filter():
    for i in range(7):
        rec(f"SELECT {i} AS qlh_page", time_ms=1000.0 + i, source="RUN")
    rec("SELECT 1 AS qlh_other_db", db="qlh_slow_other", time_ms=9999.0, source="RUN")
    threshold(500)
    first = slow(limit=3, offset=0)
    second = slow(limit=3, offset=3)
    last = slow(limit=3, offset=6)
    assert (first["total"], len(first["items"]), len(second["items"]), len(last["items"])) == (7, 3, 3, 1)
    assert not set(ids(first)) & set(ids(second))
    assert all(i["database_name"] == DB for i in first["items"])
    assert client.get("/api/slow-queries", params={"database": "qlh_slow_other"}).json()["total"] == 1
    assert client.get("/api/slow-queries", params={"limit": 101}).status_code == 422


def test_the_list_works_without_a_connection_and_exposes_no_password():
    rec("SELECT 1 AS qlh_pw", time_ms=900.0, source="RUN")
    threshold(100)
    r = client.get("/api/slow-queries", params={"database": DB})
    assert r.status_code == 200 and r.json()["total"] == 1
    assert settings.meta_db_password not in r.text


def test_the_dashboard_and_this_list_always_agree_on_how_many_are_slow():
    seed_times()
    rec("SELECT 1 AS qlh_to", time_ms=10_000.0, source="TIMEOUT")
    for ms in (1, 99, 100, 101, 4000, 9_999, 10_000, 10_001, 50_000):
        threshold(ms)
        assert dashboard_service.build(DB).totals.slow_queries == slow()["total"], ms


# --------------------------------------------------------------------------- queries stopped by the time limit

def test_a_stopped_query_is_a_lower_bound_and_is_slow_only_if_that_bound_is_above_the_threshold():
    qid = rec("SELECT 1 AS qlh_stopped", time_ms=10_000.0, source="TIMEOUT")
    threshold(500)
    (item,) = slow()["items"]
    assert item["query_id"] == qid and item["lower_bound"] is True and item["actual_time_source"] == "TIMEOUT"
    assert item["times_threshold"] == 20.0
    assert item["causes"][0]["code"] == "TIMED_OUT" and "unknown" in item["causes"][0]["evidence"]
    threshold(10_000)
    assert slow()["total"] == 0   # at least 10,000 ms does not show it is above 10,000
    threshold(20_000)
    assert slow()["total"] == 0   # we cannot claim it exceeded 20,000 ms


def test_lower_bounds_are_left_out_of_the_average_the_maximum_and_the_measured_count():
    rec("SELECT 1 AS qlh_a", time_ms=100.0, source="RUN")
    rec("SELECT 1 AS qlh_b", time_ms=300.0, source="RUN")
    rec("SELECT 1 AS qlh_c", time_ms=10_000.0, source="TIMEOUT")
    rec("SELECT 1 AS qlh_d")
    t = dashboard_service.build(DB).totals
    assert t.queries_analyzed == 4 and t.queries_with_time == 2 and t.timed_out_queries == 1
    assert t.average_ms == pytest.approx(200.0) and t.max_ms == pytest.approx(300.0)


def test_only_stopped_queries_means_no_average_at_all():
    rec("SELECT 1 AS qlh_only", time_ms=10_000.0, source="TIMEOUT")
    t = dashboard_service.build(DB).totals
    assert t.average_ms is None and t.max_ms is None and t.queries_with_time == 0 and t.timed_out_queries == 1


def test_a_maximum_time_filter_never_includes_a_query_that_took_at_least_that_long():
    fast = rec("SELECT 1 AS qlh_fast", time_ms=50.0, source="RUN")
    stopped = rec("SELECT 1 AS qlh_stop", time_ms=10_000.0, source="TIMEOUT")
    got = lambda **k: {i.query_id for i in history_service.list_history(database=DB, **k).items}  # noqa: E731
    assert got(max_ms=60_000) == {fast}                  # "at least 10 s" is not shown to be under a minute
    assert got(min_ms=5_000) == {stopped}                # but it certainly is over 5 s
    assert got(measured="yes") == {fast, stopped}


def test_a_stopped_run_replaces_an_earlier_time_and_clears_its_row_count_and_a_later_real_run_replaces_it_again():
    qid = rec("SELECT 1 AS qlh_flip", time_ms=40.0, rows=7, source="RUN")
    rec("SELECT 1 AS qlh_flip", time_ms=10_000.0, source="TIMEOUT")
    r = row(qid)
    assert float(r["actual_time_ms"]) == 10_000.0 and r["actual_time_source"] == "TIMEOUT" and r["actual_rows"] is None
    rec("SELECT 1 AS qlh_flip", time_ms=12.0, rows=3, source="RUN")
    r = row(qid)
    assert float(r["actual_time_ms"]) == 12.0 and r["actual_time_source"] == "RUN" and r["actual_rows"] == 3


def test_running_a_query_that_hits_the_time_limit_saves_it_as_at_least_the_limit(token, monkeypatch):
    monkeypatch.setattr(query_executor, "settings", SimpleNamespace(query_timeout_seconds=1, max_result_rows=1000))
    r = client.post("/api/query/execute", json={"sql": HEAVY, "database": META}, headers={"X-Session-Token": token})
    assert r.status_code == 400 and "1s limit" in r.json()["detail"]
    with get_meta_engine().connect() as c:
        h = c.execute(text("SELECT * FROM query_history WHERE query_text LIKE '%qlh!_hook!_timeout%' ESCAPE '!' AND database_name = :d"),
                      {"d": META}).mappings().one()
    assert h["actual_time_source"] == "TIMEOUT" and float(h["actual_time_ms"]) == 1000.0 and h["actual_rows"] is None
    threshold(100)
    got = client.get("/api/slow-queries", params={"database": META}).json()
    mine = [i for i in got["items"] if "qlh_hook_timeout" in i["query_text"]]
    assert len(mine) == 1 and mine[0]["lower_bound"] is True


def test_other_failures_are_not_recorded_as_slow(token):
    headers = {"X-Session-Token": token}
    assert client.post("/api/query/execute", json={"sql": "SELECT qlh_hook_missing FROM app_settings", "database": META}, headers=headers).status_code == 400
    assert client.post("/api/query/execute", json={"sql": "DELETE FROM app_settings WHERE 'qlh_hook_del' = ''", "database": META}, headers=headers).status_code == 400
    with get_meta_engine().connect() as c:
        assert c.execute(text("SELECT COUNT(*) FROM query_history WHERE query_text LIKE '%qlh!_hook!_%' ESCAPE '!'")).scalar() == 0


def test_only_time_limit_stops_are_recorded_by_the_helper():
    history_store.record_timeout(SESSION, "SELECT 1 AS qlh_h1", DB, QueryFailed("MySQL error 1054: unknown column", 1054))
    history_store.record_timeout(SESSION, "SELECT 1 AS qlh_h2", DB, ValueError("nope"))
    with get_meta_engine().connect() as c:
        assert c.execute(text("SELECT COUNT(*) FROM query_history WHERE database_name = :d"), {"d": DB}).scalar() == 0


def test_an_explain_analyze_that_hits_the_limit_is_recorded_the_same_way(token, monkeypatch):
    def stopped(*a, **k):
        raise QueryFailed("Query stopped: it ran longer than the 1s limit.", 3024, timeout_s=1)
    monkeypatch.setattr(analyze_route, "explain_analyze", stopped)
    r = client.post("/api/analyze/explain-analyze", json={"sql": "SELECT setting_key FROM app_settings WHERE 'qlh_hook_ea' <> ''",
                                                          "database": META, "confirm": True}, headers={"X-Session-Token": token})
    assert r.status_code == 400
    with get_meta_engine().connect() as c:
        h = c.execute(text("SELECT actual_time_source, actual_time_ms FROM query_history WHERE query_text LIKE '%qlh!_hook!_ea%' ESCAPE '!'")).one()
    assert h[0] == "TIMEOUT" and float(h[1]) == 1000.0


def test_a_failure_to_save_a_stopped_query_does_not_change_the_error_the_user_sees(token, monkeypatch):
    monkeypatch.setattr(query_executor, "settings", SimpleNamespace(query_timeout_seconds=1, max_result_rows=1000))
    monkeypatch.setattr(history_store, "record", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("meta db down")))
    r = client.post("/api/query/execute", json={"sql": HEAVY, "database": META}, headers={"X-Session-Token": token})
    assert r.status_code == 400 and "1s limit" in r.json()["detail"]


# --------------------------------------------------------------------------- causes and saved recommendations

def test_causes_come_from_the_saved_plan_and_query_text_and_say_when_there_is_no_plan():
    with_plan = rec("SELECT * FROM orders WHERE YEAR(created) = 2022", plan_summary={"est_cost": 5.0, "est_rows": 200_000, "used_index": False, "full_scan": True},
                    time_ms=900.0, source="RUN")
    no_plan = rec("SELECT * FROM orders WHERE YEAR(created) = 2023", time_ms=800.0, source="RUN")
    threshold(100)
    by_id = {i["query_id"]: i for i in slow()["items"]}
    got = [c["code"] for c in by_id[with_plan]["causes"]]
    assert got == ["FULL_TABLE_SCAN", "LARGE_ESTIMATE", "SELECT_STAR", "FUNCTION_ON_COLUMN"]
    assert by_id[with_plan]["needs_plan"] is False
    assert by_id[no_plan]["needs_plan"] is True
    assert [c["code"] for c in by_id[no_plan]["causes"]] == ["SELECT_STAR", "FUNCTION_ON_COLUMN"]  # nothing invented from a plan that was never saved


def test_saved_recommendations_are_listed_with_the_latest_benchmark_verdict():
    qid = rec("SELECT 1 AS qlh_opt", time_ms=700.0, source="RUN")
    oid = add_optimization(qid, title="Replace the correlated subquery", status="APPROVED")
    add_benchmark(oid, "faster")
    add_benchmark(oid, "slower")       # the latest one decides
    add_optimization(qid, title="Another idea")
    threshold(100)
    (item,) = slow()["items"]
    by_title = {o["title"]: o for o in item["optimizations"]}
    assert by_title["Replace the correlated subquery"]["latest_verdict"] == "slower"
    assert by_title["Replace the correlated subquery"]["status"] == "APPROVED"
    assert by_title["Another idea"]["latest_verdict"] is None


def test_a_threshold_with_no_matching_queries_gives_an_empty_list_with_the_notes():
    rec("SELECT 1 AS qlh_quick", time_ms=1.0, source="RUN")
    threshold(500)
    body = slow()
    assert body["items"] == [] and body["total"] == 0 and body["threshold_ms"] == 500
    assert any("lower bound" in n or "at least" in n for n in body["notes"])
