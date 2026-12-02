"""Index Impact Simulator against a real MySQL server.

The fixture table (qls_orders, 100,000 rows) lives in the metadata database, never in the user's demo database. Every test
starts with no index on it and the saved history for it removed, and the table goes away at the end. These tests create and
drop REAL indexes there; that is the point of the feature.
"""
import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.config import settings
from app.database.meta import get_meta_engine
from app.database.session_store import add_session, remove_session
from app.main import app
from app.schemas.connection import ConnectionRequest
from app.services import benchmark_service as bench
from app.services import benchmark_store, connection_service, dashboard_service, index_ddl, recommendation_store
from app.services import simulator_service as sim
from app.services.query_executor import QueryFailed, QueryRejected
from app.services.recommendation_service import analyze_for_indexes

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
DB = settings.meta_db_name
client = TestClient(app)
DIGITS = " UNION ".join(f"SELECT {i} AS i" for i in range(10))
SQL = "SELECT id, amount FROM qls_orders WHERE customer_id = 7"
EXPECTED_ROWS = 20


def clear_history():
    with get_meta_engine().begin() as c:
        c.execute(text("DELETE FROM query_history WHERE query_text LIKE :p"), {"p": "%qls\\_%"})


def live_indexes() -> set[str]:
    with get_meta_engine().connect() as c:
        rows = c.execute(
            text("SELECT DISTINCT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = :d AND TABLE_NAME = 'qls_orders'"),
            {"d": DB}).scalars().all()
    return {r for r in rows if r != "PRIMARY"}


def scalar(sql, **p):
    with get_meta_engine().connect() as c:
        return c.execute(text(sql), p).scalar()


def run_sql(sql):
    with get_meta_engine().begin() as c:
        c.exec_driver_sql(sql)


@pytest.fixture(scope="module")
def table():
    eng = get_meta_engine()
    clear_history()
    with eng.begin() as c:
        c.exec_driver_sql("DROP TABLE IF EXISTS qls_orders")
        c.exec_driver_sql("CREATE TABLE qls_orders (id INT AUTO_INCREMENT PRIMARY KEY, customer_id INT NOT NULL, "
                          "status VARCHAR(10) NOT NULL, amount DECIMAL(10,2) NOT NULL)")
        c.exec_driver_sql(
            "INSERT INTO qls_orders (customer_id, status, amount) SELECT MOD(n, 5000), ELT(1 + MOD(n, 4), 'new', 'paid', 'sent', 'done'), "
            "10 + MOD(n * 37, 900) FROM (SELECT a.i*10000 + b.i*1000 + c.i*100 + d.i*10 + e.i AS n "
            f"FROM ({DIGITS}) a, ({DIGITS}) b, ({DIGITS}) c, ({DIGITS}) d, ({DIGITS}) e) t")
        c.exec_driver_sql("ANALYZE TABLE qls_orders")
    yield
    clear_history()
    with eng.begin() as c:
        c.exec_driver_sql("DROP TABLE IF EXISTS qls_orders")


@pytest.fixture(autouse=True)
def clean(table):
    clear_history()
    for name in live_indexes():
        run_sql(f"DROP INDEX `{name}` ON qls_orders")
    yield
    clear_history()
    for name in live_indexes():
        run_sql(f"DROP INDEX `{name}` ON qls_orders")


@pytest.fixture()
def session(table):
    s = connection_service.open_session(ConnectionRequest(
        host=settings.meta_db_host, port=settings.meta_db_port, username=settings.meta_db_user,
        password=settings.meta_db_password, database=DB))
    token = add_session(s)
    yield s
    remove_session(token)


@pytest.fixture()
def token(table):
    t = client.post("/api/connections/connect", json={
        "host": settings.meta_db_host, "port": settings.meta_db_port, "username": settings.meta_db_user,
        "password": settings.meta_db_password, "database": DB}).json()["session_token"]
    yield t
    client.post("/api/connections/disconnect", headers={"X-Session-Token": t})


@pytest.fixture()
def ddl_calls(monkeypatch):
    """Records every statement sent through the only DDL entry point, and still runs it."""
    calls: list[str] = []
    real = index_ddl.run_ddl

    def spy(session, db, sql, what):
        calls.append(sql)
        return real(session, db, sql, what)
    monkeypatch.setattr(index_ddl, "run_ddl", spy)
    return calls


def make_rec(session, approve=True):
    res = analyze_for_indexes(session, SQL, DB)
    rec = next(r for r in res.recommendations if r.table == "qls_orders")
    assert rec.columns[0].name == "customer_id"
    if approve:
        assert client.post(f"/api/recommendations/{rec.id}/decision", json={"decision": "APPROVED"}).status_code == 200
    return rec


def status_of(oid):
    return scalar("SELECT status FROM optimization_history WHERE optimization_id = :i", i=oid)


def set_details(oid, **changes):
    d = json.loads(scalar("SELECT details_json FROM optimization_history WHERE optimization_id = :i", i=oid))
    d.update(changes)
    with get_meta_engine().begin() as c:
        c.execute(text("UPDATE optimization_history SET details_json = :j WHERE optimization_id = :i"), {"j": json.dumps(d), "i": oid})


def benchmark_count(oid):
    return scalar("SELECT COUNT(*) FROM performance_metrics WHERE optimization_id = :i", i=oid)


def crafted(monkeypatch, before_ms, after_ms, rows_before=EXPECTED_ROWS, rows_after=EXPECTED_ROWS):
    """Replace only the timing loop with given numbers. The index is still really created and the plans really read."""
    calls = {"n": 0}

    def fake(execute, sql, runs, warmup, budget_s, clock=None):
        calls["n"] += 1
        ms, rows = (before_ms, rows_before) if calls["n"] == 1 else (after_ms, rows_after)
        return bench.Series(warmup_ms=[ms[0]], runs_ms=list(ms), rows=rows)
    monkeypatch.setattr(bench, "run_series", fake)


# ---- the real thing ------------------------------------------------------------------------------------------

def test_a_real_index_is_created_measured_and_stored(session, ddl_calls):
    rec = make_rec(session)
    assert live_indexes() == set()
    assert scalar("SELECT COUNT(*) FROM qls_orders WHERE customer_id = 7") == EXPECTED_ROWS

    r = sim.run_simulation(session, rec.id, confirm=True, runs=3)

    # the index really exists, with the recommended columns, and exactly one DDL statement was sent
    assert live_indexes() == {rec.index_name}
    assert ddl_calls == [f"CREATE INDEX `{rec.index_name}` ON `qls_orders` (`customer_id`) ALGORITHM=INPLACE LOCK=NONE"]
    assert status_of(rec.id) == "APPLIED"
    # the plan really changed from a full scan to an index lookup
    assert "qls_orders" in r.original.full_table_scans and r.original.indexes_used == []
    assert r.optimized.full_table_scans == [] and any(rec.index_name in k for k in r.optimized.indexes_used)
    assert {a.access_type for a in r.original.access} == {"ALL"} and {a.access_type for a in r.optimized.access} == {"ref"}
    # the numbers are real measurements with the right shape
    assert r.kind == "INDEX" and r.index_name == rec.index_name and r.index_table == "qls_orders" and r.index_columns == ["customer_id"]
    assert r.runs == 3 and len(r.original.stats.runs_ms) == len(r.optimized.stats.runs_ms) == 3
    assert len(r.original.stats.warmup_ms) == len(r.optimized.stats.warmup_ms) == 1
    assert r.original.rows_returned == r.optimized.rows_returned == EXPECTED_ROWS and r.rows_match
    assert r.results_identical is True and "Same results" in r.results_note
    assert r.verdict == "faster" and r.significant and r.improvement_pct > 50 and r.original.stats.mean_ms > r.optimized.stats.mean_ms
    assert r.original.actual_rows_read > 10 * r.optimized.actual_rows_read
    assert f"'{rec.index_name}'" in " ".join(r.caveats) and "NOT measured" in " ".join(r.caveats)

    # stored, and readable again exactly as it was
    assert r.id and benchmark_count(rec.id) == 1
    loaded = benchmark_store.load_result(r.id)
    assert loaded.kind == "INDEX" and loaded.optimized.stats.mean_ms == r.optimized.stats.mean_ms and loaded.create_sql == r.create_sql
    # the query's saved time is the time it has now, with the index
    assert scalar("SELECT actual_time_source FROM query_history WHERE query_id = :q", q=r.query_id) == "BENCHMARK"
    assert float(scalar("SELECT actual_time_ms FROM query_history WHERE query_id = :q", q=r.query_id)) == pytest.approx(r.optimized.stats.mean_ms)
    # and it shows on the dashboard, labelled by index
    comp = next(c for c in dashboard_service.build(DB).comparisons if c.optimization_id == rec.id)
    assert comp.kind == "INDEX" and comp.label == f"Index {rec.index_name} on qls_orders" and comp.verdict == "faster"


def test_dropping_removes_the_index_resets_status_and_keeps_the_results(session, ddl_calls):
    rec = make_rec(session)
    sim.run_simulation(session, rec.id, confirm=True, runs=3)
    ddl_calls.clear()

    with pytest.raises(sim.ConfirmationRequired) as e:
        sim.drop_index(session, rec.id, confirm=False)
    assert f"DROP INDEX `{rec.index_name}` ON `qls_orders`" in str(e.value)
    assert live_indexes() == {rec.index_name} and ddl_calls == []

    out = sim.drop_index(session, rec.id, confirm=True)
    assert out.dropped and out.status == "APPROVED"
    assert ddl_calls == [f"DROP INDEX `{rec.index_name}` ON `qls_orders` ALGORITHM=INPLACE LOCK=NONE"]
    assert live_indexes() == set() and status_of(rec.id) == "APPROVED"
    assert benchmark_count(rec.id) == 1  # the saved simulation is kept

    with pytest.raises(sim.SimulationNotAllowed) as e2:  # nothing left to drop
        sim.drop_index(session, rec.id, confirm=True)
    assert e2.value.reason == "not_applied"


def test_an_index_that_does_not_help_is_reported_as_slower_never_as_a_win(session, monkeypatch):
    rec = make_rec(session)
    crafted(monkeypatch, [10.0, 10.2, 9.8, 10.1, 9.9], [20.0, 20.3, 19.7, 20.1, 19.9])
    r = sim.run_simulation(session, rec.id, confirm=True, runs=5)
    assert r.verdict == "slower" and r.improvement_pct < 0 and "SLOWER" in r.explanation and "faster" not in r.explanation.lower().replace("slower", "")
    comp = next(c for c in dashboard_service.build(DB).comparisons if c.optimization_id == rec.id)
    assert comp.verdict == "slower"
    totals = dashboard_service.build(DB).totals
    assert totals.verdicts["slower"] >= 1


def test_identical_timings_are_no_clear_difference(session, monkeypatch):
    rec = make_rec(session)
    crafted(monkeypatch, [10.0, 10.3, 9.7, 10.1, 9.9], [10.1, 9.8, 10.2, 9.9, 10.0])
    r = sim.run_simulation(session, rec.id, confirm=True, runs=5)
    assert r.verdict == "no_clear_difference" and not r.significant and "No improvement can be claimed" in r.explanation


def test_different_row_counts_give_no_speed_conclusion(session, monkeypatch):
    rec = make_rec(session)
    crafted(monkeypatch, [10.0, 10.1, 9.9], [1.0, 1.1, 0.9], rows_before=20, rows_after=21)
    r = sim.run_simulation(session, rec.id, confirm=True, runs=3)
    assert r.verdict == "insufficient_data" and not r.rows_match and "different results" in r.explanation
    assert live_indexes() == {rec.index_name} and status_of(rec.id) == "APPLIED"  # the index is still there and says so


# ---- every gate: no index may be created -------------------------------------------------------------------------

def test_nothing_happens_without_confirmation_and_the_message_shows_the_exact_statement(session, ddl_calls):
    rec = make_rec(session)
    with pytest.raises(sim.ConfirmationRequired) as e:
        sim.run_simulation(session, rec.id, confirm=False)
    assert f"CREATE INDEX `{rec.index_name}` ON `qls_orders` (`customer_id`) ALGORITHM=INPLACE LOCK=NONE" in str(e.value)
    assert ddl_calls == [] and live_indexes() == set() and status_of(rec.id) == "APPROVED"


@pytest.mark.parametrize("decision", ["PROPOSED", "REJECTED"])
def test_only_an_approved_recommendation_can_be_built(session, ddl_calls, decision):
    rec = make_rec(session, approve=False)
    if decision == "REJECTED":
        client.post(f"/api/recommendations/{rec.id}/decision", json={"decision": "REJECTED"})
    with pytest.raises(sim.SimulationNotAllowed) as e:
        sim.run_simulation(session, rec.id, confirm=True)
    assert e.value.reason == "not_approved" and ddl_calls == [] and live_indexes() == set()


def test_an_index_with_the_same_name_is_never_touched_or_replaced(session, ddl_calls):
    rec = make_rec(session)
    run_sql(f"CREATE INDEX `{rec.index_name}` ON qls_orders (status)")
    with pytest.raises(sim.SimulationNotAllowed) as e:
        sim.run_simulation(session, rec.id, confirm=True)
    assert e.value.reason == "name_exists" and ddl_calls == []
    assert index_ddl.index_matches(index_ddl.read_state(session, DB, index_ddl.IndexSpec("qls_orders", rec.index_name, (("status", "ASC"),))),
                                   index_ddl.IndexSpec("qls_orders", rec.index_name, (("status", "ASC"),)))


def test_an_equivalent_index_that_already_exists_blocks_it(session, ddl_calls):
    rec = make_rec(session)
    run_sql("CREATE INDEX idx_manual ON qls_orders (customer_id, status)")
    with pytest.raises(sim.SimulationNotAllowed) as e:
        sim.run_simulation(session, rec.id, confirm=True)
    assert e.value.reason == "equivalent" and "idx_manual" in str(e.value) and ddl_calls == []
    assert live_indexes() == {"idx_manual"}


def test_a_table_above_the_size_limit_is_refused(session, ddl_calls, monkeypatch):
    rec = make_rec(session)
    monkeypatch.setattr(index_ddl, "MAX_TABLE_ROWS", 10)
    with pytest.raises(sim.SimulationNotAllowed) as e:
        sim.run_simulation(session, rec.id, confirm=True)
    assert e.value.reason == "too_large" and "limit" in str(e.value) and ddl_calls == [] and live_indexes() == set()


def test_a_missing_column_is_refused(session, ddl_calls):
    rec = make_rec(session)
    set_details(rec.id, index_name="idx_orders_nope", columns=[{"name": "nope", "direction": "ASC"}],
                create_sql="CREATE INDEX `idx_orders_nope` ON `qls_orders` (`nope`)")
    with pytest.raises(sim.SimulationNotAllowed) as e:
        sim.run_simulation(session, rec.id, confirm=True)
    assert e.value.reason == "no_column" and ddl_calls == []


def test_a_tampered_or_injected_recommendation_is_refused_before_any_sql_runs(session, ddl_calls):
    rec = make_rec(session)
    original = json.loads(scalar("SELECT details_json FROM optimization_history WHERE optimization_id = :i", i=rec.id))
    for changes in (
        {"create_sql": original["create_sql"] + "; DROP TABLE qls_orders"},
        {"table": "qls_orders`; DROP TABLE qls_orders; --"},
        {"index_name": "x` ON `qls_orders` (`id`); DROP TABLE qls_orders; -- "},
    ):
        set_details(rec.id, **original)
        set_details(rec.id, **changes)
        with pytest.raises(sim.SimulationNotAllowed) as e:
            sim.run_simulation(session, rec.id, confirm=True)
        assert e.value.reason == "invalid"
    assert ddl_calls == [] and scalar("SELECT COUNT(*) FROM qls_orders") == 100_000 and live_indexes() == set()


def test_a_baseline_that_fails_creates_no_index(session, ddl_calls):
    rec = make_rec(session)
    with get_meta_engine().begin() as c:
        c.execute(text("UPDATE optimization_history SET original_sql = 'SELECT nope FROM qls_orders WHERE customer_id = 7' WHERE optimization_id = :i"), {"i": rec.id})
    with pytest.raises(sim.SimulationNotAllowed) as e:
        sim.run_simulation(session, rec.id, confirm=True)
    assert e.value.reason == "baseline_failed" and "nothing was changed" in str(e.value) and ddl_calls == [] and live_indexes() == set()
    assert status_of(rec.id) == "APPROVED"


def test_a_query_too_slow_to_measure_creates_no_index(session, ddl_calls, monkeypatch):
    rec = make_rec(session)
    monkeypatch.setattr(bench, "BENCH_BUDGET_SECONDS", -1)  # the time budget is already spent: no measured run can finish
    with pytest.raises(sim.SimulationNotAllowed) as e:
        sim.run_simulation(session, rec.id, confirm=True)
    assert e.value.reason == "too_slow" and ddl_calls == [] and live_indexes() == set()


def test_a_query_that_is_not_a_select_is_rejected_and_never_run(session, ddl_calls):
    rec = make_rec(session)
    with get_meta_engine().begin() as c:
        c.execute(text("UPDATE optimization_history SET original_sql = 'DELETE FROM qls_orders' WHERE optimization_id = :i"), {"i": rec.id})
    with pytest.raises(QueryRejected):
        sim.run_simulation(session, rec.id, confirm=True)
    assert scalar("SELECT COUNT(*) FROM qls_orders") == 100_000 and ddl_calls == []


def test_only_one_simulation_runs_at_a_time(session, ddl_calls):
    rec = make_rec(session)
    assert sim._busy.acquire(blocking=False)
    try:
        with pytest.raises(sim.SimulationBusy):
            sim.run_simulation(session, rec.id, confirm=True)
    finally:
        sim._busy.release()
    assert ddl_calls == [] and live_indexes() == set()


# ---- failures around CREATE INDEX are reported truthfully --------------------------------------------------------------

def test_a_failed_create_says_nothing_was_changed(session, monkeypatch):
    rec = make_rec(session)

    def fail(*a, **k):
        raise QueryFailed("Permission denied: the connected MySQL user is not allowed to create an index (it needs the INDEX privilege).", 1142)
    monkeypatch.setattr(index_ddl, "run_ddl", fail)
    with pytest.raises(sim.SimulationFailed) as e:
        sim.run_simulation(session, rec.id, confirm=True)
    assert e.value.index_created is False and "nothing was changed" in str(e.value) and "INDEX privilege" in str(e.value)
    assert status_of(rec.id) == "APPROVED" and live_indexes() == set() and benchmark_count(rec.id) == 0


def test_a_create_that_reports_an_error_but_did_build_the_index_is_detected(session, monkeypatch):
    rec = make_rec(session)
    real = index_ddl.run_ddl

    def build_then_lose_connection(s, db, sql, what):
        real(s, db, sql, what)
        raise QueryFailed("The connection to MySQL was lost while the statement ran.", 2013)
    monkeypatch.setattr(index_ddl, "run_ddl", build_then_lose_connection)
    with pytest.raises(sim.SimulationFailed) as e:
        sim.run_simulation(session, rec.id, confirm=True)
    assert e.value.index_created is True and e.value.status == "APPLIED" and "does exist now" in str(e.value)
    assert status_of(rec.id) == "APPLIED" and live_indexes() == {rec.index_name}


def test_a_failure_after_the_index_exists_keeps_it_saves_no_result_and_offers_drop(session, monkeypatch):
    rec = make_rec(session)
    real = bench.run_series
    calls = {"n": 0}

    def second_series_fails(*a, **k):
        calls["n"] += 1
        if calls["n"] == 2:
            raise QueryFailed("Query stopped: it ran longer than the 10s limit.", 3024, timeout_s=10)
        return real(*a, **k)
    monkeypatch.setattr(bench, "run_series", second_series_fails)
    with pytest.raises(sim.SimulationFailed) as e:
        sim.run_simulation(session, rec.id, confirm=True, runs=3)
    assert e.value.index_created is True and e.value.status == "APPLIED" and "still in your database" in str(e.value)
    assert live_indexes() == {rec.index_name} and status_of(rec.id) == "APPLIED" and benchmark_count(rec.id) == 0
    monkeypatch.setattr(bench, "run_series", real)
    assert sim.drop_index(session, rec.id, confirm=True).dropped and live_indexes() == set()


# ---- drop gates ----------------------------------------------------------------------------------------------

def test_an_index_gone_outside_querylens_just_resets_the_status(session, ddl_calls):
    rec = make_rec(session)
    recommendation_store.set_applied(rec.id, True)
    out = sim.drop_index(session, rec.id, confirm=False)
    assert not out.dropped and out.status == "APPROVED" and "no longer in the database" in out.message
    assert ddl_calls == [] and status_of(rec.id) == "APPROVED"


def test_a_different_index_with_the_same_name_is_never_dropped(session, ddl_calls):
    rec = make_rec(session)
    run_sql(f"CREATE INDEX `{rec.index_name}` ON qls_orders (status)")
    recommendation_store.set_applied(rec.id, True)
    with pytest.raises(sim.SimulationNotAllowed) as e:
        sim.drop_index(session, rec.id, confirm=True)
    assert e.value.reason == "different_index" and ddl_calls == [] and live_indexes() == {rec.index_name}


def test_an_index_querylens_did_not_create_is_never_dropped(session, ddl_calls):
    rec = make_rec(session)  # approved, not applied
    run_sql(f"CREATE INDEX `{rec.index_name}` ON qls_orders (customer_id)")
    with pytest.raises(sim.SimulationNotAllowed) as e:
        sim.drop_index(session, rec.id, confirm=True)
    assert e.value.reason == "not_applied" and ddl_calls == [] and live_indexes() == {rec.index_name}


# ---- the API ----------------------------------------------------------------------------------------------------

def test_api_flow_preview_confirm_run_candidates_drop(session, token):
    rec = make_rec(session)
    h = {"X-Session-Token": token}

    assert client.get(f"/api/simulator/preview?optimization_id={rec.id}").status_code == 401  # needs a connection
    p = client.get(f"/api/simulator/preview?optimization_id={rec.id}", headers=h).json()
    assert p["create_statement"] == f"CREATE INDEX `{rec.index_name}` ON `qls_orders` (`customer_id`) ALGORITHM=INPLACE LOCK=NONE"
    assert p["drop_statement"].startswith("DROP INDEX") and p["can_simulate"] and not p["can_drop"] and p["conflicts"] == []
    assert p["table_rows_estimate"] > 50_000 and p["engine"] == "InnoDB" and p["limits"]["max_table_rows"] == 5_000_000
    assert live_indexes() == set()  # a preview changes nothing

    no_confirm = client.post("/api/simulator/run", json={"optimization_id": rec.id}, headers=h)
    assert no_confirm.status_code == 409 and no_confirm.json()["requires_confirmation"] and p["create_statement"] in no_confirm.json()["detail"]
    assert live_indexes() == set()

    run = client.post("/api/simulator/run", json={"optimization_id": rec.id, "confirm": True, "runs": 3}, headers=h)
    assert run.status_code == 200, run.text
    body = run.json()
    assert body["kind"] == "INDEX" and body["verdict"] == "faster" and body["index_name"] == rec.index_name
    assert client.get(f"/api/benchmarks/{body['id']}").json()["kind"] == "INDEX"

    cands = client.get("/api/simulator/candidates").json()
    mine = next(c for c in cands if c["optimization_id"] == rec.id)
    assert mine["status"] == "APPLIED" and mine["simulation_count"] == 1 and mine["last_simulation"]["verdict"] == "faster"
    p2 = client.get(f"/api/simulator/preview?optimization_id={rec.id}", headers=h).json()
    assert p2["created_by_querylens"] and p2["can_drop"] and not p2["can_simulate"] and p2["index_exists_now"]

    assert client.post("/api/simulator/drop", json={"optimization_id": rec.id}, headers=h).status_code == 409
    assert live_indexes() == {rec.index_name}
    dropped = client.post("/api/simulator/drop", json={"optimization_id": rec.id, "confirm": True}, headers=h)
    assert dropped.status_code == 200 and dropped.json()["dropped"] and live_indexes() == set()
    assert next(c for c in client.get("/api/simulator/candidates").json() if c["optimization_id"] == rec.id)["status"] == "APPROVED"


def test_api_unknown_and_non_index_ids_are_404(session, token):
    h = {"X-Session-Token": token}
    assert client.get("/api/simulator/preview?optimization_id=999999999", headers=h).status_code == 404
    assert client.post("/api/simulator/run", json={"optimization_id": 999999999, "confirm": True}, headers=h).status_code == 404
    rec = make_rec(session)
    with get_meta_engine().begin() as c:
        rid = int(c.execute(text(
            "INSERT INTO optimization_history (query_id, kind, rule_code, original_sql, suggested_sql, explanation) "
            "SELECT query_id, 'REWRITE', 'TEST_MANUAL', original_sql, original_sql, 'manual' FROM optimization_history WHERE optimization_id = :i"),
            {"i": rec.id}).lastrowid)
    assert client.post("/api/simulator/run", json={"optimization_id": rid, "confirm": True}, headers=h).status_code == 404


def test_api_reports_a_failure_after_creation_with_the_real_state(session, token, monkeypatch):
    rec = make_rec(session)
    real = bench.run_series
    calls = {"n": 0}

    def second_fails(*a, **k):
        calls["n"] += 1
        if calls["n"] == 2:
            raise QueryFailed("boom", 1)
        return real(*a, **k)
    monkeypatch.setattr(bench, "run_series", second_fails)
    r = client.post("/api/simulator/run", json={"optimization_id": rec.id, "confirm": True, "runs": 3}, headers={"X-Session-Token": token})
    assert r.status_code == 502
    body = r.json()
    assert body["index_created"] is True and body["status"] == "APPLIED" and "still in your database" in body["detail"]
    assert live_indexes() == {rec.index_name}


def test_candidates_list_only_approved_or_applied_index_recommendations(session):
    approved = make_rec(session)
    ids = [c.optimization_id for c in sim.candidates()]
    assert approved.id in ids
    client.post(f"/api/recommendations/{approved.id}/decision", json={"decision": "REJECTED"})
    assert approved.id not in [c.optimization_id for c in sim.candidates()]
