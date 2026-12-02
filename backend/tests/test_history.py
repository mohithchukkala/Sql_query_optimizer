"""Query history: recording, search/filter/sort/paging, detail, and that nothing sensitive is stored or returned.

Test rows use database names starting with 'qlh_' (or SQL text containing 'qlh_hook'), and are removed afterwards,
so they never mix with real history. Real MySQL; no mocks except where a failure is being simulated.
"""
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.analyzers.sql_parser import extract, parse_sql
from app.database.config import settings
from app.database.meta import get_meta_engine
from app.main import app
from app.services import history_store, history_service

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import init_meta  # noqa: E402

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
client = TestClient(app)
SESSION = SimpleNamespace(connection_id=None)
DB = settings.meta_db_name


def creds():
    return {"host": settings.meta_db_host, "port": settings.meta_db_port, "username": settings.meta_db_user,
            "password": settings.meta_db_password, "database": DB}


def scalar(sql, **p):
    with get_meta_engine().connect() as c:
        return c.execute(text(sql), p).scalar()


def row(query_id):
    with get_meta_engine().connect() as c:
        return c.execute(text("SELECT * FROM query_history WHERE query_id = :q"), {"q": query_id}).mappings().first()


@pytest.fixture(scope="module", autouse=True)
def tables():
    init_meta.main()


@pytest.fixture(autouse=True)
def cleanup():
    def wipe():
        with get_meta_engine().begin() as c:  # optimization/metric rows go with them (ON DELETE CASCADE)
            c.execute(text("DELETE FROM query_history WHERE database_name LIKE 'qlh!_%' ESCAPE '!' OR query_text LIKE '%qlh!_hook%' ESCAPE '!'"))
    wipe()
    yield
    wipe()


@pytest.fixture()
def token():
    t = client.post("/api/connections/connect", json=creds()).json()["session_token"]
    yield t
    client.post("/api/connections/disconnect", headers={"X-Session-Token": t})


def rec(db, sql, **kw):
    return history_store.record(SESSION, db, sql, **kw)


def add_optimization(query_id, kind="REWRITE", status="PROPOSED", title="A rewrite", equivalence="NOT_CHECKED"):
    with get_meta_engine().begin() as c:
        return int(c.execute(
            text("INSERT INTO optimization_history (query_id, kind, rule_code, original_sql, suggested_sql, explanation, status, "
                 "equivalence, details_json) VALUES (:q, :k, 'QLH_TEST', 'SELECT 1', 'SELECT 1', 'because', :s, :e, :d)"),
            {"q": query_id, "k": kind, "s": status, "e": equivalence, "d": json.dumps({"title": title})},
        ).lastrowid)


def add_benchmark(optimization_id, orig_ms, opt_ms, verdict, improvement=None):
    with get_meta_engine().begin() as c:
        return int(c.execute(
            text("INSERT INTO performance_metrics (optimization_id, runs, orig_avg_ms, opt_avg_ms, improvement_pct, details_json) "
                 "VALUES (:o, 5, :a, :b, :i, :d)"),
            {"o": optimization_id, "a": orig_ms, "b": opt_ms, "i": improvement, "d": json.dumps({"verdict": verdict})},
        ).lastrowid)


# --------------------------------------------------------------------------- classification

@pytest.mark.parametrize("sql,kind", [
    ("SELECT a FROM t WHERE a = 1", "SIMPLE"),
    ("SELECT a FROM t JOIN u ON t.id = u.id", "JOIN"),
    ("SELECT a FROM t WHERE a > (SELECT AVG(a) FROM t)", "SUBQUERY"),
    ("SELECT dept, COUNT(*) FROM t GROUP BY dept", "AGGREGATE"),
    ("SELECT COUNT(*) FROM t", "AGGREGATE"),
    ("SELECT a FROM t UNION SELECT a FROM u", "SET_OPERATION"),
])
def test_query_kind_comes_from_the_parse(sql, kind):
    assert history_store.classify(extract(parse_sql(sql).statements[0])) == kind


# --------------------------------------------------------------------------- recording

def test_a_query_is_saved_once_and_refreshed_on_every_later_analysis():
    first = rec("qlh_a", "SELECT 1 AS qlh_one", plan_summary={"est_cost": 2.5, "est_rows": 10, "used_index": True, "full_scan": False})
    again = rec("qlh_a", "select 1   as qlh_one")  # same query, different spacing/case
    assert first == again
    assert scalar("SELECT COUNT(*) FROM query_history WHERE database_name = 'qlh_a'") == 1
    r = row(first)
    assert float(r["est_cost"]) == 2.5 and r["est_rows"] == 10 and r["used_index"] == 1 and r["full_scan"] == 0  # not erased
    assert r["query_kind"] == "SIMPLE" and r["statement_type"] == "SELECT"


def test_the_same_sql_on_another_database_is_a_separate_entry():
    assert rec("qlh_a", "SELECT 1 AS qlh_two") != rec("qlh_b", "SELECT 1 AS qlh_two")


def test_a_measured_time_is_stored_with_its_source_and_time():
    qid = rec("qlh_a", "SELECT 1 AS qlh_three", time_ms=12.5, rows=3, source="RUN")
    r = row(qid)
    assert float(r["actual_time_ms"]) == 12.5 and r["actual_rows"] == 3 and r["actual_time_source"] == "RUN"
    assert r["executed_at"] is not None


def test_a_later_measurement_replaces_the_time_and_its_source_but_a_plain_analysis_keeps_it():
    qid = rec("qlh_a", "SELECT 1 AS qlh_four", time_ms=40.0, rows=7, source="RUN")
    rec("qlh_a", "SELECT 1 AS qlh_four", plan_summary={"est_cost": 1.0, "est_rows": 5, "used_index": False, "full_scan": True})
    r = row(qid)
    assert float(r["actual_time_ms"]) == 40.0 and r["actual_time_source"] == "RUN" and r["actual_rows"] == 7
    rec("qlh_a", "SELECT 1 AS qlh_four", time_ms=3.0, source="EXPLAIN_ANALYZE")
    r = row(qid)
    assert float(r["actual_time_ms"]) == 3.0 and r["actual_time_source"] == "EXPLAIN_ANALYZE"
    assert r["actual_rows"] == 7  # an unknown row count never erases a known one


def test_a_time_without_a_source_is_refused():
    with pytest.raises(ValueError):
        rec("qlh_a", "SELECT 1 AS qlh_five", time_ms=1.0)
    with pytest.raises(ValueError):
        rec("qlh_a", "SELECT 1 AS qlh_five", time_ms=1.0, source="GUESS")


def test_only_read_only_selects_are_ever_recorded():
    assert rec("qlh_a", "DELETE FROM app_settings") is None
    assert rec("qlh_a", "UPDATE app_settings SET setting_value = '1'") is None
    assert rec("qlh_a", "SELECT 1; SELECT 2") is None
    assert scalar("SELECT COUNT(*) FROM query_history WHERE database_name = 'qlh_a'") == 0


def test_a_failure_to_save_never_breaks_the_caller(monkeypatch):
    monkeypatch.setattr(history_store, "record", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("meta db down")))
    history_store.record_quietly(SESSION, "qlh_a", "SELECT 1")  # must not raise


def test_backfill_classifies_old_rows_and_skips_what_it_cannot_parse():
    good = rec("qlh_a", "SELECT a FROM t JOIN u ON t.id = u.id")
    with get_meta_engine().begin() as c:
        c.execute(text("UPDATE query_history SET query_kind = NULL WHERE query_id = :q"), {"q": good})
        bad = int(c.execute(text("INSERT INTO query_history (database_name, query_text, query_hash, statement_type) "
                                 "VALUES ('qlh_a', 'SELEC broken (', 'qlh-broken-hash', 'SELECT')")).lastrowid)
    assert history_store.backfill_kinds() >= 1
    assert row(good)["query_kind"] == "JOIN"
    assert row(bad)["query_kind"] is None


# --------------------------------------------------------------------------- search, filters, sorting, paging

def seed_list():
    ids = {}
    ids["fast"] = rec("qlh_list", "SELECT 'qlh_alpha' AS c", time_ms=5.0, source="RUN")
    ids["slow"] = rec("qlh_list", "SELECT 'qlh_beta' AS c FROM app_settings", time_ms=800.0, source="BENCHMARK")
    ids["mid"] = rec("qlh_list", "SELECT k.setting_key FROM app_settings k JOIN app_settings v ON v.setting_key = k.setting_key", time_ms=60.0, source="EXPLAIN_ANALYZE")
    ids["never"] = rec("qlh_list", "SELECT COUNT(*) AS qlh_gamma FROM app_settings")
    ids["other"] = rec("qlh_other", "SELECT 'qlh_alpha' AS c", time_ms=9.0, source="RUN")
    return ids


def ids_of(res):
    return [i.query_id for i in res.items]


def test_search_matches_query_text_and_database_name_case_insensitively():
    ids = seed_list()
    assert set(ids_of(history_service.list_history(search="QLH_ALPHA"))) == {ids["fast"], ids["other"]}
    assert set(ids_of(history_service.list_history(search="qlh_other"))) == {ids["other"]}  # matched the database name
    assert history_service.list_history(search="nothing-like-this-exists-qlh").total == 0


def test_a_typed_percent_or_underscore_is_not_a_wildcard():
    rec("qlh_list", "SELECT 'qlh_100%' AS c")
    rec("qlh_list", "SELECT 'qlh_1000' AS c")
    rec("qlh_list", "SELECT 'qlhX1000' AS c")
    assert history_service.list_history(search="qlh_100%", database="qlh_list").total == 1
    assert history_service.list_history(search="qlh_1000", database="qlh_list").total == 1  # not qlhX1000
    assert history_service.list_history(search="%", database="qlh_list").total == 1


def test_filter_by_execution_time_range():
    ids = seed_list()
    got = lambda **k: set(ids_of(history_service.list_history(database="qlh_list", **k)))  # noqa: E731
    assert got(min_ms=50) == {ids["slow"], ids["mid"]}
    assert got(max_ms=60) == {ids["fast"], ids["mid"]}
    assert got(min_ms=10, max_ms=100) == {ids["mid"]}
    assert ids["never"] not in got(min_ms=0)  # a query that was never measured is not "fast"
    assert got(measured="no") == {ids["never"]}
    assert got(measured="yes") == {ids["fast"], ids["slow"], ids["mid"]}


def test_filter_by_query_type_and_database():
    ids = seed_list()
    assert ids_of(history_service.list_history(database="qlh_list", kind="JOIN")) == [ids["mid"]]
    assert ids_of(history_service.list_history(database="qlh_list", kind="AGGREGATE")) == [ids["never"]]
    assert ids_of(history_service.list_history(database="qlh_other")) == [ids["other"]]
    assert history_service.list_history(database="qlh_list", kind="JOIN", min_ms=100).total == 0  # filters combine with AND


def test_sorting_puts_unmeasured_queries_last_in_both_directions():
    ids = seed_list()
    asc = ids_of(history_service.list_history(database="qlh_list", sort="actual_time_ms", order="asc"))
    desc = ids_of(history_service.list_history(database="qlh_list", sort="actual_time_ms", order="desc"))
    assert asc == [ids["fast"], ids["mid"], ids["slow"], ids["never"]]
    assert desc == [ids["slow"], ids["mid"], ids["fast"], ids["never"]]


def test_paging_reports_the_total_and_does_not_overlap():
    for i in range(7):
        rec("qlh_page", f"SELECT {i} AS qlh_p")
    p1 = history_service.list_history(database="qlh_page", limit=3, offset=0)
    p2 = history_service.list_history(database="qlh_page", limit=3, offset=3)
    p3 = history_service.list_history(database="qlh_page", limit=3, offset=6)
    assert (p1.total, len(p1.items), len(p2.items), len(p3.items)) == (7, 3, 3, 1)
    assert not set(ids_of(p1)) & set(ids_of(p2)) and not set(ids_of(p2)) & set(ids_of(p3))


def test_filters_list_real_databases_and_types():
    rec("qlh_filters", "SELECT 1 AS qlh_f")
    f = history_service.filters()
    assert "qlh_filters" in f.databases
    assert f.kinds == ["SIMPLE", "JOIN", "SUBQUERY", "AGGREGATE", "SET_OPERATION"]
    assert f.slow_threshold_ms > 0


def test_the_list_api_works_without_a_database_connection_and_rejects_bad_input():
    seed_list()
    ok = client.get("/api/history", params={"database": "qlh_list", "sort": "actual_time_ms", "order": "desc", "min_ms": 50})
    assert ok.status_code == 200 and ok.json()["total"] == 2
    assert client.get("/api/history", params={"sort": "password"}).status_code == 400
    assert client.get("/api/history", params={"order": "up"}).status_code == 400
    assert client.get("/api/history", params={"kind": "DROP"}).status_code == 400
    assert client.get("/api/history", params={"min_ms": 10, "max_ms": 5}).status_code == 400
    assert client.get("/api/history", params={"limit": 101}).status_code == 422
    assert client.get("/api/history", params={"min_ms": -1}).status_code == 422


def test_search_text_cannot_inject_sql():
    seed_list()
    r = client.get("/api/history", params={"search": "x' OR '1'='1", "database": "qlh_list"})
    assert r.status_code == 200 and r.json()["total"] == 0
    assert scalar("SELECT COUNT(*) FROM query_history WHERE database_name = 'qlh_list'") == 4


# --------------------------------------------------------------------------- detail

def test_detail_reopens_the_analysis_with_its_recommendations_and_benchmarks():
    qid = rec("qlh_detail", "SELECT a FROM t JOIN u ON t.id = u.id", plan_summary={"est_cost": 4.0, "est_rows": 9, "used_index": False, "full_scan": True},
              time_ms=30.8, source="BENCHMARK")
    oid = add_optimization(qid, title="Replace the thing", status="APPROVED", equivalence="VERIFIED")
    add_benchmark(oid, 30.8, 156.0, "slower", improvement=-406.5)
    add_optimization(qid, kind="INDEX", title="Add an index")
    body = client.get(f"/api/history/{qid}").json()
    assert body["item"]["query_id"] == qid and body["item"]["actual_time_source"] == "BENCHMARK"
    assert body["item"]["optimization_count"] == 2 and body["item"]["benchmark_count"] == 1
    assert body["tables"] == ["t", "u"] and body["parsed"]["joins"]
    by_title = {o["title"]: o for o in body["optimizations"]}
    assert by_title["Replace the thing"]["status"] == "APPROVED" and by_title["Replace the thing"]["equivalence"] == "VERIFIED"
    b = by_title["Replace the thing"]["benchmarks"][0]
    assert b["verdict"] == "slower" and b["original_mean_ms"] == 30.8 and b["optimized_mean_ms"] == 156.0 and b["improvement_pct"] == -406.5
    assert by_title["Add an index"]["benchmarks"] == []


def test_an_unknown_query_id_is_a_404():
    assert client.get("/api/history/999999999").status_code == 404


def test_nothing_returned_by_history_or_dashboard_contains_the_database_password():
    qid = rec("qlh_secret", "SELECT 1 AS qlh_s", time_ms=1.0, source="RUN")
    blob = " ".join([
        client.get("/api/history", params={"database": "qlh_secret"}).text, client.get(f"/api/history/{qid}").text,
        client.get("/api/history/filters").text, client.get("/api/dashboard", params={"database": "qlh_secret"}).text,
    ])
    assert settings.meta_db_password not in blob
    with get_meta_engine().connect() as c:
        stored = c.execute(text("SELECT CONCAT_WS(' ', query_text, tables_json, parse_json) FROM query_history WHERE query_id = :q"), {"q": qid}).scalar()
    assert settings.meta_db_password not in stored


# --------------------------------------------------------------------------- the real flows record into the history

def history_for(marker):
    with get_meta_engine().connect() as c:
        return c.execute(text("SELECT * FROM query_history WHERE query_text LIKE :m ESCAPE '!' AND database_name = :db"),
                         {"m": f"%{marker}%", "db": DB}).mappings().all()


def test_running_a_query_in_the_editor_saves_it_with_its_measured_time(token):
    sql = "SELECT setting_key FROM app_settings WHERE setting_key <> 'qlh_hook_run'"
    r = client.post("/api/query/execute", json={"sql": sql, "database": DB}, headers={"X-Session-Token": token})
    assert r.status_code == 200
    (h,) = history_for("qlh!_hook!_run")
    assert h["actual_time_source"] == "RUN" and float(h["actual_time_ms"]) == pytest.approx(r.json()["elapsed_ms"], abs=0.01)
    assert h["actual_rows"] == r.json()["row_count"] and h["query_kind"] == "SIMPLE" and h["executed_at"] is not None


def test_plain_explain_saves_the_query_with_a_plan_estimate_and_no_time(token):
    sql = "SELECT setting_key FROM app_settings WHERE setting_key <> 'qlh_hook_plan'"
    assert client.post("/api/analyze/plan", json={"sql": sql, "database": DB}, headers={"X-Session-Token": token}).status_code == 200
    (h,) = history_for("qlh!_hook!_plan")
    assert h["est_rows"] is not None and h["used_index"] is not None and h["full_scan"] is not None
    assert h["actual_time_ms"] is None and h["actual_time_source"] is None  # EXPLAIN does not run the query


def test_explain_analyze_saves_the_engine_measured_time(token):
    sql = "SELECT setting_key FROM app_settings WHERE setting_key <> 'qlh_hook_analyze'"
    r = client.post("/api/analyze/explain-analyze", json={"sql": sql, "database": DB, "confirm": True}, headers={"X-Session-Token": token})
    assert r.status_code == 200, r.text
    (h,) = history_for("qlh!_hook!_analyze")
    assert h["actual_time_source"] == "EXPLAIN_ANALYZE" and h["actual_time_ms"] is not None and h["est_rows"] is not None


def test_one_query_across_the_three_flows_stays_one_history_entry(token):
    sql = "SELECT setting_key FROM app_settings WHERE setting_key <> 'qlh_hook_all'"
    headers = {"X-Session-Token": token}
    for path, body in (("/api/analyze/plan", {}), ("/api/query/execute", {}), ("/api/analyze/explain-analyze", {"confirm": True})):
        assert client.post(path, json={"sql": sql, "database": DB, **body}, headers=headers).status_code == 200
    (h,) = history_for("qlh!_hook!_all")
    assert h["est_rows"] is not None and h["actual_time_source"] == "EXPLAIN_ANALYZE"


def test_rejected_and_failed_queries_are_not_saved(token):
    headers = {"X-Session-Token": token}
    bad = client.post("/api/query/execute", json={"sql": "DELETE FROM app_settings WHERE 'qlh_hook_bad' = ''", "database": DB}, headers=headers)
    assert bad.status_code == 400
    missing = client.post("/api/query/execute", json={"sql": "SELECT qlh_hook_nocolumn FROM app_settings", "database": DB}, headers=headers)
    assert missing.status_code == 400
    assert history_for("qlh!_hook!_bad") == [] and history_for("qlh!_hook!_nocolumn") == []


def test_the_query_still_runs_when_saving_to_the_history_fails(token, monkeypatch):
    monkeypatch.setattr(history_store, "record", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("meta db down")))
    sql = "SELECT setting_key FROM app_settings WHERE setting_key <> 'qlh_hook_down'"
    r = client.post("/api/query/execute", json={"sql": sql, "database": DB}, headers={"X-Session-Token": token})
    assert r.status_code == 200 and r.json()["row_count"] > 0
    assert history_for("qlh!_hook!_down") == []
