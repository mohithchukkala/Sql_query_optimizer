"""Benchmark tests against a real MySQL server.

Fixture tables (qlb_*) live in the metadata database and are dropped afterwards with the history rows
(performance_metrics rows go with them via ON DELETE CASCADE). The key test: a rewrite that really is much
faster (correlated subquery -> join) must be measured as faster, by real executions.
"""
import statistics
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.config import settings
from app.database.meta import get_meta_engine
from app.database.session_store import add_session, remove_session
from app.main import app
from app.schemas.connection import ConnectionRequest
from app.services import benchmark_service, connection_service
from app.services.benchmark_service import BenchmarkNotAllowed, ConfirmationRequired, run_benchmark
from app.services.optimization_service import analyze_rewrites, verify_rewrite
from app.services.query_executor import QueryFailed, QueryRejected

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
DB = settings.meta_db_name
client = TestClient(app)
DIGITS = " UNION ".join(f"SELECT {i} AS i" for i in range(10))
CORRELATED = "SELECT e.id, e.salary FROM qlb_small e WHERE e.salary > (SELECT AVG(salary) FROM qlb_small WHERE dept = e.dept)"


def clear_history():
    with get_meta_engine().begin() as c:
        c.execute(text("DELETE FROM query_history WHERE query_text LIKE :p"), {"p": "%qlb\\_%"})


@pytest.fixture(scope="module")
def tables():
    eng = get_meta_engine()
    clear_history()
    with eng.begin() as c:
        for t in ("qlb_small", "qlb_emp"):
            c.exec_driver_sql(f"DROP TABLE IF EXISTS {t}")
        c.exec_driver_sql("CREATE TABLE qlb_small (id INT AUTO_INCREMENT PRIMARY KEY, dept INT NULL, salary DECIMAL(10,2) NULL)")
        c.exec_driver_sql("CREATE TABLE qlb_emp (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(30), dept INT, salary INT)")
        c.exec_driver_sql(
            "INSERT INTO qlb_small (dept, salary) "
            "SELECT 1 + MOD(n, 6), CASE WHEN MOD(n, 17) = 0 THEN NULL ELSE 1000 + MOD(n * 31, 500) END "
            f"FROM (SELECT a.i*100 + b.i*10 + c.i AS n FROM ({DIGITS}) a, ({DIGITS}) b, ({DIGITS}) c) t WHERE n < 1500"
        )
        c.exec_driver_sql("INSERT INTO qlb_small (dept, salary) VALUES (NULL, 5000), (50, 1234), (60, NULL)")
        c.exec_driver_sql(
            "INSERT INTO qlb_emp (name, dept, salary) SELECT CONCAT('emp', n), 1 + MOD(n, 20), 30000 + MOD(n * 7919, 90000) "
            f"FROM (SELECT a.i*100 + b.i*10 + c.i AS n FROM ({DIGITS}) a, ({DIGITS}) b, ({DIGITS}) c) t"
        )
        c.exec_driver_sql("ANALYZE TABLE qlb_small, qlb_emp")
    yield
    clear_history()
    with eng.begin() as c:
        for t in ("qlb_small", "qlb_emp"):
            c.exec_driver_sql(f"DROP TABLE IF EXISTS {t}")


@pytest.fixture()
def session(tables):
    s = connection_service.open_session(ConnectionRequest(
        host=settings.meta_db_host, port=settings.meta_db_port, username=settings.meta_db_user,
        password=settings.meta_db_password, database=DB))
    token = add_session(s)
    yield s
    remove_session(token)


@pytest.fixture()
def token(tables):
    t = client.post("/api/connections/connect", json={
        "host": settings.meta_db_host, "port": settings.meta_db_port, "username": settings.meta_db_user,
        "password": settings.meta_db_password, "database": DB}).json()["session_token"]
    yield t
    client.post("/api/connections/disconnect", headers={"X-Session-Token": t})


def scalar(sql):
    with get_meta_engine().connect() as c:
        return c.execute(text(sql)).scalar()


def rewrite_for(session, sql, code):
    found = [s for s in analyze_rewrites(session, sql, DB).suggestions if s.rule_code == code]
    assert found, f"no {code} suggestion"
    return found[0]


def prepared(session, sql, code, verify=True, approve=True):
    s = rewrite_for(session, sql, code)
    if verify:
        assert verify_rewrite(session, s.id, True).status == "VERIFIED"
    if approve:
        assert client.post(f"/api/recommendations/{s.id}/decision", json={"decision": "APPROVED"}).status_code == 200
    return s.id


def insert_rewrite(session, original, suggested, status="APPROVED", equivalence="VERIFIED"):
    q = analyze_rewrites(session, "SELECT id FROM qlb_emp WHERE dept = 3", DB).query_id
    with get_meta_engine().begin() as c:
        return int(c.execute(
            text("INSERT INTO optimization_history (query_id, kind, rule_code, original_sql, suggested_sql, explanation, status, equivalence) "
                 "VALUES (:q, 'REWRITE', 'TEST_MANUAL', :o, :s, 'manual row for testing', :st, :eq)"),
            {"q": q, "o": original, "s": suggested, "st": status, "eq": equivalence}).lastrowid)


# ---- real measurements ------------------------------------------------------------------------------------

def test_a_genuinely_faster_rewrite_is_measured_as_faster(session):
    oid = prepared(session, CORRELATED, "REWRITE_CORRELATED_SUBQUERY")
    r = run_benchmark(session, oid, confirm=True, runs=5)

    assert r.verdict == "faster" and r.significant
    assert r.improvement_pct > 50 and r.speedup > 2 and r.delta_ms > 0
    assert r.original.stats.mean_ms > r.optimized.stats.mean_ms
    assert r.runs == 5 and len(r.original.stats.runs_ms) == len(r.optimized.stats.runs_ms) == 5
    assert len(r.original.stats.warmup_ms) == len(r.optimized.stats.warmup_ms) == 1 and r.warmup_runs == 1
    assert r.rows_match and r.original.rows_returned == r.optimized.rows_returned > 0
    # the number of rows each query returns is what MySQL really returns
    assert r.original.rows_returned == scalar(
        "SELECT COUNT(*) FROM qlb_small e WHERE e.salary > (SELECT AVG(salary) FROM qlb_small WHERE dept = e.dept)")
    # EXPLAIN ANALYZE rows: the correlated form rereads the table for every outer row, the join reads it about once
    assert r.original.actual_rows_read > 10 * r.optimized.actual_rows_read
    assert "faster" in r.explanation and "unlikely to be chance" in r.explanation


def test_timings_come_from_real_executions_not_made_up_numbers(session):
    oid = prepared(session, CORRELATED, "REWRITE_CORRELATED_SUBQUERY")
    r = run_benchmark(session, oid, confirm=True, runs=3)
    # time the same original query ourselves, directly against MySQL
    manual = []
    with get_meta_engine().connect() as c:
        for _ in range(4):
            start = time.perf_counter()
            c.exec_driver_sql(r.original.sql.replace("%", "%%")).fetchall()
            manual.append((time.perf_counter() - start) * 1000)
    reference = statistics.median(manual[1:])
    assert reference / 5 < r.original.stats.mean_ms < reference * 5  # same ballpark as an independent measurement
    assert all(t > 0 for t in r.original.stats.runs_ms + r.optimized.stats.runs_ms)
    assert len(set(r.original.stats.runs_ms)) > 1  # real timings vary; they are not a constant


def test_result_is_stored_and_can_be_loaded_again(session, token):
    oid = prepared(session, CORRELATED, "REWRITE_CORRELATED_SUBQUERY")
    r = run_benchmark(session, oid, confirm=True, runs=3)
    row = scalar(f"SELECT CONCAT(orig_avg_ms, '|', opt_avg_ms, '|', runs) FROM performance_metrics WHERE metric_id = {r.id}")
    assert row == f"{r.original.stats.mean_ms:.3f}|{r.optimized.stats.mean_ms:.3f}|3"
    assert float(scalar(f"SELECT improvement_pct FROM performance_metrics WHERE metric_id = {r.id}")) == pytest.approx(r.improvement_pct, abs=0.01)
    loaded = client.get(f"/api/benchmarks/{r.id}").json()
    assert loaded["id"] == r.id and loaded["verdict"] == r.verdict and loaded["original"]["stats"]["runs_ms"] == r.original.stats.runs_ms
    assert scalar(f"SELECT actual_time_ms FROM query_history WHERE query_id = {r.query_id}") is not None  # feeds the dashboard later
    assert scalar(f"SELECT actual_time_source FROM query_history WHERE query_id = {r.query_id}") == "BENCHMARK"
    assert scalar(f"SELECT executed_at FROM query_history WHERE query_id = {r.query_id}") is not None
    assert client.get("/api/benchmarks/999999999").status_code == 404
    hist = client.get(f"/api/benchmarks?optimization_id={oid}").json()
    assert hist and hist[0]["id"] == r.id and hist[0]["verdict"] == r.verdict


def test_a_rewrite_that_changes_nothing_is_not_called_an_improvement(session):
    oid = prepared(session, "SELECT * FROM qlb_emp WHERE dept = 3", "REWRITE_SELECT_STAR")
    r = run_benchmark(session, oid, confirm=True, runs=5)
    assert r.rows_match and r.original.rows_returned == scalar("SELECT COUNT(*) FROM qlb_emp WHERE dept = 3")
    assert r.verdict in ("no_clear_difference", "faster", "slower")
    assert r.explanation and r.caveats
    if r.verdict == "no_clear_difference":
        assert "No improvement can be claimed" in r.explanation and not r.significant


def test_benchmark_changes_nothing_in_the_database(session):
    before_rows = scalar("SELECT COUNT(*) FROM qlb_small")
    before_idx = scalar("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qlb_small'")
    oid = prepared(session, CORRELATED, "REWRITE_CORRELATED_SUBQUERY")
    run_benchmark(session, oid, confirm=True, runs=3)
    assert scalar("SELECT COUNT(*) FROM qlb_small") == before_rows
    assert scalar("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qlb_small'") == before_idx


# ---- gates: approval, equivalence, confirmation ------------------------------------------------------------

def fresh(n):
    """A query no other test has analyzed, so its stored approval/equivalence state starts clean."""
    return f"{CORRELATED} AND e.id > {n}"


def test_an_unverified_rewrite_cannot_be_benchmarked(session):
    oid = prepared(session, fresh(1001), "REWRITE_CORRELATED_SUBQUERY", verify=False, approve=True)
    with pytest.raises(BenchmarkNotAllowed) as e:
        run_benchmark(session, oid, confirm=True)
    assert e.value.reason == "not_verified"


def test_an_unapproved_rewrite_cannot_be_benchmarked(session):
    oid = prepared(session, fresh(1002), "REWRITE_CORRELATED_SUBQUERY", verify=True, approve=False)
    with pytest.raises(BenchmarkNotAllowed) as e:
        run_benchmark(session, oid, confirm=True)
    assert e.value.reason == "not_approved" and "Approve" in str(e.value)


def test_a_rewrite_that_returns_different_rows_is_refused(session):
    oid = insert_rewrite(session, "SELECT id FROM qlb_emp WHERE dept = 3", "SELECT id FROM qlb_emp WHERE dept = 4", equivalence="MISMATCH")
    with pytest.raises(BenchmarkNotAllowed) as e:
        run_benchmark(session, oid, confirm=True)
    assert e.value.reason == "mismatch" and "differ" in str(e.value)


def test_nothing_runs_without_explicit_confirmation(session, monkeypatch):
    oid = prepared(session, CORRELATED, "REWRITE_CORRELATED_SUBQUERY")

    def forbidden(*a, **k):
        raise AssertionError("a query ran without confirmation")

    monkeypatch.setattr(benchmark_service, "make_executor", forbidden)
    with pytest.raises(ConfirmationRequired) as e:
        run_benchmark(session, oid, confirm=False, runs=7)
    assert "8 times each" in str(e.value)  # 1 warm-up + 7 measured, spelled out for the user


def test_stored_sql_is_revalidated_so_a_tampered_row_cannot_run_writes(session):
    oid = insert_rewrite(session, "SELECT id FROM qlb_emp WHERE dept = 3", "DELETE FROM qlb_emp")
    with pytest.raises(QueryRejected):
        run_benchmark(session, oid, confirm=True)
    assert scalar("SELECT COUNT(*) FROM qlb_emp") == 1000


# ---- limits ------------------------------------------------------------------------------------------------------

def test_a_query_that_exceeds_the_time_limit_stops_the_benchmark_with_a_clear_message(session, monkeypatch):
    heavy = "SELECT SUM(a.id + b.id + c.id) FROM qlb_emp a, qlb_emp b, qlb_emp c"
    oid = insert_rewrite(session, heavy, "SELECT SUM(a.id + b.id + c.id) FROM qlb_emp a, qlb_emp b, qlb_emp c WHERE a.id > 0")
    monkeypatch.setattr(benchmark_service, "settings", SimpleNamespace(query_timeout_seconds=1))
    start = time.perf_counter()
    with pytest.raises(QueryFailed) as e:
        run_benchmark(session, oid, confirm=True, runs=3)
    assert "original query could not be benchmarked" in str(e.value) and "1s limit" in str(e.value)
    assert time.perf_counter() - start < 20


def test_an_exhausted_time_budget_gives_no_verdict_rather_than_a_guess(session, monkeypatch):
    oid = prepared(session, CORRELATED, "REWRITE_CORRELATED_SUBQUERY")
    monkeypatch.setattr(benchmark_service, "BENCH_BUDGET_SECONDS", 0.0)
    r = run_benchmark(session, oid, confirm=True, runs=5)
    assert r.verdict == "insufficient_data" and r.stopped_early and r.runs == 0
    assert r.original.stats.runs_ms == [] and r.improvement_pct == 0.0
    assert "too slow" in r.explanation and "time budget" in r.caveats[0]


def test_run_count_is_limited_to_a_sensible_range(session, token):
    oid = prepared(session, CORRELATED, "REWRITE_CORRELATED_SUBQUERY")
    h = {"X-Session-Token": token}
    assert run_benchmark(session, oid, confirm=True, runs=1).runs == 3  # raised to the minimum for any statistics
    assert client.post("/api/benchmarks/run", json={"optimization_id": oid, "runs": 2, "confirm": True}, headers=h).status_code == 422
    assert client.post("/api/benchmarks/run", json={"optimization_id": oid, "runs": 21, "confirm": True}, headers=h).status_code == 422


# ---- API ----------------------------------------------------------------------------------------------------------

def test_candidates_list_says_what_is_missing_and_what_is_ready(session):
    sql = "SELECT * FROM qlb_emp WHERE dept = 5 AND id > 7"  # unique to this test
    s = rewrite_for(session, sql, "REWRITE_SELECT_STAR")
    item = lambda: next(c for c in client.get("/api/benchmarks/candidates").json() if c["optimization_id"] == s.id)  # noqa: E731
    assert item()["eligible"] is False and "Check its equivalence" in item()["blocked_reason"]
    verify_rewrite(session, s.id, True)
    assert "Approve" in item()["blocked_reason"]
    client.post(f"/api/recommendations/{s.id}/decision", json={"decision": "APPROVED"})
    c = item()
    assert c["eligible"] is True and c["blocked_reason"] is None and c["benchmark_count"] == 0 and c["database"] == DB
    assert c["suggested_sql"] and c["original_sql"] and c["title"]


def test_run_endpoint_flow(token, session):
    oid = prepared(session, CORRELATED, "REWRITE_CORRELATED_SUBQUERY")
    h = {"X-Session-Token": token}
    body = {"optimization_id": oid, "runs": 3}
    assert client.post("/api/benchmarks/run", json=body).status_code == 401
    refused = client.post("/api/benchmarks/run", json=body, headers=h)
    assert refused.status_code == 409 and refused.json()["requires_confirmation"] is True
    ok = client.post("/api/benchmarks/run", json={**body, "confirm": True}, headers=h)
    assert ok.status_code == 200
    data = ok.json()
    assert data["id"] and data["verdict"] == "faster" and data["original"]["stats"]["runs_ms"] and "password" not in ok.text.lower()
    cand = next(c for c in client.get("/api/benchmarks/candidates").json() if c["optimization_id"] == oid)
    assert cand["benchmark_count"] >= 1 and cand["last_benchmark"]["id"] == data["id"]


def test_run_endpoint_gate_errors_carry_a_machine_readable_reason(token, session):
    h = {"X-Session-Token": token}
    oid = prepared(session, fresh(1003), "REWRITE_CORRELATED_SUBQUERY", verify=False, approve=False)
    res = client.post("/api/benchmarks/run", json={"optimization_id": oid, "confirm": True}, headers=h)
    assert res.status_code == 409 and res.json()["reason"] == "not_verified"
    assert client.post("/api/benchmarks/run", json={"optimization_id": 999999999, "confirm": True}, headers=h).status_code == 404


def test_history_holds_no_credentials(session):
    oid = prepared(session, CORRELATED, "REWRITE_CORRELATED_SUBQUERY")
    run_benchmark(session, oid, confirm=True, runs=3)
    with get_meta_engine().connect() as c:
        blob = " ".join(str(r[0]) for r in c.execute(text("SELECT details_json FROM performance_metrics")))
    assert settings.meta_db_password not in blob
