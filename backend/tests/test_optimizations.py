"""SQL optimization tests against a real MySQL server.

Fixture tables (qlo_*) live in the metadata database and are dropped afterwards together with the history
rows these tests create. The central test: every rewrite rule is run on real data, including awkward rows
(NULLs, boundary timestamps, decimals either side of a threshold), and the rewritten query must return
exactly the same result as the original.
"""
import datetime
from decimal import Decimal

import pytest
import sqlglot
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.config import settings
from app.database.meta import get_meta_engine
from app.database.session_store import add_session, remove_session
from app.main import app
from app.optimizers.rewrite_rules import Rewrite
from app.schemas.connection import ConnectionRequest
from app.schemas.optimization import Change
from app.services import connection_service, optimization_service
from app.services.optimization_service import analyze_rewrites, compare_result_sets, verify_rewrite
from app.services.query_executor import QueryRejected

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
DB = settings.meta_db_name
client = TestClient(app)
DIGITS = " UNION ".join(f"SELECT {i} AS i" for i in range(10))
ROWS = 20_000


def clear_history():
    with get_meta_engine().begin() as c:
        c.execute(text("DELETE FROM query_history WHERE query_text LIKE :p"), {"p": "%qlo\\_%"})


@pytest.fixture(scope="module")
def tables():
    eng = get_meta_engine()
    clear_history()
    with eng.begin() as c:
        for t in ("qlo_emp", "qlo_small"):
            c.exec_driver_sql(f"DROP TABLE IF EXISTS {t}")
        c.exec_driver_sql(
            "CREATE TABLE qlo_emp (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(30), code VARCHAR(10) COLLATE utf8mb4_bin, "
            "dept INT NULL, salary DECIMAL(10,2) NULL, joined DATE, created DATETIME, score DOUBLE)"
        )
        c.exec_driver_sql("CREATE TABLE qlo_small (id INT AUTO_INCREMENT PRIMARY KEY, dept INT NULL, salary DECIMAL(10,2) NULL)")
        c.exec_driver_sql(
            "INSERT INTO qlo_emp (name, code, dept, salary, joined, created, score) "
            "SELECT CONCAT('emp', t.n), CONCAT('c', MOD(t.n, 50)), 1 + MOD(t.n * 7919, 20), "
            "ROUND(30000 + MOD(t.n * 7919, 4000000) / 100, 2), DATE_ADD('2020-01-01', INTERVAL MOD(t.n * 37, 1826) DAY), "
            "TIMESTAMP(DATE_ADD('2024-01-01', INTERVAL MOD(t.n, 365) DAY), SEC_TO_TIME(MOD(t.n * 977, 86400))), MOD(t.n, 1000) / 10 "
            f"FROM (SELECT a.i*1000 + b.i*100 + c.i*10 + d.i AS n FROM ({DIGITS}) a, ({DIGITS}) b, ({DIGITS}) c, ({DIGITS}) d) t "
            "CROSS JOIN (SELECT 1 UNION SELECT 2) k"
        )
        # Awkward rows that a careless rewrite would get wrong
        c.exec_driver_sql(
            "INSERT INTO qlo_emp (name, code, dept, salary, joined, created, score) VALUES "
            "('ABC', 'x1', 3, 48999.99, '2022-12-31', '2024-03-04 00:00:00', 1), "
            "('abc', 'x2', 3, 49000.00, '2022-01-01', '2024-03-04 23:59:59', 2), "
            "('Abc', 'x3', 7, 49000.01, '2021-12-31', '2024-03-05 00:00:00', 3), "
            "('abd', 'x4', 98, NULL, '2023-01-01', '2024-03-03 23:59:59', 4), "
            "('nul1', 'x5', NULL, NULL, '2022-06-15', NULL, NULL), "
            "('nul2', 'x6', 99, 51000, NULL, '2024-03-04 12:00:00', 5)"
        )
        c.exec_driver_sql(
            "INSERT INTO qlo_small (dept, salary) "
            "SELECT 1 + MOD(n, 6), CASE WHEN MOD(n, 17) = 0 THEN NULL ELSE 1000 + MOD(n * 31, 500) END "
            f"FROM (SELECT a.i*100 + b.i*10 + c.i AS n FROM ({DIGITS}) a, ({DIGITS}) b, ({DIGITS}) c) t WHERE n < 1500"
        )
        c.exec_driver_sql(
            "INSERT INTO qlo_small (dept, salary) VALUES (NULL, 5000), (NULL, 10), (50, 1234), (60, NULL), (60, NULL)"
        )
        c.exec_driver_sql("ANALYZE TABLE qlo_emp, qlo_small")
    yield
    clear_history()
    with eng.begin() as c:
        for t in ("qlo_emp", "qlo_small"):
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


@pytest.fixture()
def joined_index(tables):
    eng = get_meta_engine()
    with eng.begin() as c:
        c.exec_driver_sql("CREATE INDEX idx_qlo_joined ON qlo_emp (joined)")
        c.exec_driver_sql("ANALYZE TABLE qlo_emp")
    yield
    with eng.begin() as c:
        c.exec_driver_sql("DROP INDEX idx_qlo_joined ON qlo_emp")


def scalar(sql):
    with get_meta_engine().connect() as c:
        return c.execute(text(sql)).scalar()


def rewrite_for(session, sql, code):
    result = analyze_rewrites(session, sql, DB)
    found = [s for s in result.suggestions if s.rule_code == code]
    assert found, f"no {code} suggestion; got {[s.rule_code for s in result.suggestions]}; discarded {result.discarded}"
    return found[0]


# ---- every rewrite rule must return exactly the same rows on real data --------------------------

EQUIVALENCE_CASES = [
    ("REWRITE_YEAR", "SELECT id, joined FROM qlo_emp WHERE YEAR(joined) = 2022"),
    ("REWRITE_YEAR", "SELECT id FROM qlo_emp WHERE YEAR(joined) <> 2022"),
    ("REWRITE_YEAR", "SELECT id FROM qlo_emp WHERE YEAR(joined) > 2022"),
    ("REWRITE_YEAR", "SELECT id FROM qlo_emp WHERE YEAR(joined) <= 2021"),
    ("REWRITE_DATE", "SELECT id FROM qlo_emp WHERE DATE(created) = '2024-03-04'"),
    ("REWRITE_DATE", "SELECT id FROM qlo_emp WHERE DATE(created) > '2024-03-04' AND dept = 3"),
    ("REWRITE_ARITHMETIC", "SELECT id, salary FROM qlo_emp WHERE salary + 1000 > 50000"),
    ("REWRITE_ARITHMETIC", "SELECT id FROM qlo_emp WHERE salary - 0.01 = 48999.98"),
    ("REWRITE_CASE", "SELECT id, name FROM qlo_emp WHERE LOWER(name) = 'abc'"),
    ("REWRITE_CASE", "SELECT id, name FROM qlo_emp WHERE UPPER(name) = 'ABC'"),
    ("REWRITE_OR_TO_IN", "SELECT id FROM qlo_emp WHERE dept = 3 OR dept = 7 OR dept = 98"),
    ("REWRITE_HAVING_TO_WHERE", "SELECT dept, COUNT(*) AS n FROM qlo_emp GROUP BY dept HAVING dept > 15 AND COUNT(*) > 1"),
    ("REWRITE_HAVING_TO_WHERE", "SELECT dept FROM qlo_emp GROUP BY dept HAVING dept IS NOT NULL AND dept < 5"),
    ("REWRITE_SELECT_STAR", "SELECT * FROM qlo_emp WHERE dept = 99"),
    ("REWRITE_CORRELATED_SUBQUERY",
     "SELECT e.id, e.salary FROM qlo_small e WHERE e.salary > (SELECT AVG(salary) FROM qlo_small WHERE dept = e.dept)"),
    ("REWRITE_CORRELATED_SUBQUERY",
     "SELECT * FROM qlo_small e WHERE e.salary = (SELECT MAX(x.salary) FROM qlo_small x WHERE x.dept = e.dept AND x.salary > 1100)"),
    ("REWRITE_CORRELATED_SUBQUERY",
     "SELECT e.id FROM qlo_small e WHERE e.salary > (SELECT MIN(salary) FROM qlo_small WHERE dept = e.dept)"),
]


@pytest.mark.parametrize("code,sql", EQUIVALENCE_CASES, ids=[f"{c}:{i}" for i, (c, _) in enumerate(EQUIVALENCE_CASES)])
def test_rewrite_returns_identical_results_on_real_data(session, code, sql):
    s = rewrite_for(session, sql, code)
    assert s.validation.mysql_accepts and s.validation.read_only_select
    assert s.id is not None and s.equivalence.status == "NOT_CHECKED"
    result = verify_rewrite(session, s.id, confirm=True)
    assert result.status == "VERIFIED", result.detail
    assert "not a proof" in result.detail


def test_combined_rewrite_is_also_equivalent(session):
    sql = "SELECT * FROM qlo_emp WHERE YEAR(joined) = 2022 AND LOWER(name) = 'emp100'"
    result = analyze_rewrites(session, sql, DB)
    combined = [s for s in result.suggestions if "+" in s.rule_code][0]
    assert verify_rewrite(session, combined.id, True).status == "VERIFIED"


def test_the_rewrites_are_not_vacuous_the_original_returns_rows(session):
    # guards against a "VERIFIED" that only means both queries returned nothing
    assert scalar("SELECT COUNT(*) FROM qlo_emp WHERE YEAR(joined) = 2022") > 1000
    assert scalar("SELECT COUNT(*) FROM qlo_emp WHERE LOWER(name) = 'abc'") == 3
    assert scalar("SELECT COUNT(*) FROM qlo_emp WHERE DATE(created) = '2024-03-04'") >= 2
    assert scalar("SELECT COUNT(*) FROM qlo_emp WHERE salary + 1000 > 50000") > 100


# ---- validation and plan comparison, without running the suggestion --------------------------------

def test_suggestions_are_validated_with_explain_before_being_shown(session):
    s = rewrite_for(session, "SELECT id FROM qlo_emp WHERE YEAR(joined) = 2022", "REWRITE_YEAR")
    assert s.validation.syntax_ok and s.validation.mysql_accepts
    assert "joined >= '2022-01-01'" in s.suggested_sql and "YEAR(" not in s.suggested_sql
    stmt = sqlglot.parse_one(s.suggested_sql, read="mysql")
    assert stmt.key == "select"


def test_plan_comparison_shows_a_lower_estimate_once_the_column_is_indexed(session, joined_index):
    s = rewrite_for(session, "SELECT id FROM qlo_emp WHERE YEAR(joined) = 2022", "REWRITE_YEAR")
    cmp = s.plan_comparison
    assert cmp.verdict == "lower_estimate"
    assert cmp.suggested.est_rows_examined < cmp.original.est_rows_examined
    # With the index, MySQL answers the YEAR() query by reading the WHOLE index; the range query reads only part of it.
    assert "qlo_emp" in cmp.original.full_index_scans and "qlo_emp" not in cmp.suggested.full_index_scans
    assert "Full index scan avoided on: qlo_emp" in cmp.note
    assert "idx_qlo_joined" in " ".join(cmp.suggested.indexes_used)
    assert cmp.suggested.access[0].access_type == "range"
    assert "not measurements" in cmp.note  # never presented as a measured speed-up


def test_without_an_index_the_rewrite_is_not_claimed_to_be_better(session):
    s = rewrite_for(session, "SELECT id FROM qlo_emp WHERE YEAR(joined) = 2022", "REWRITE_YEAR")
    assert s.plan_comparison.verdict in ("same_estimate", "unknown", "higher_estimate")
    assert "avoided" not in s.plan_comparison.note.lower()  # no index on the column: nothing is gained, and it says so


def test_analysis_never_executes_a_suggested_query(session, monkeypatch):
    def forbidden(*a, **k):
        raise AssertionError("a suggested query was executed during analysis")

    monkeypatch.setattr(optimization_service, "_fetch", forbidden)
    result = analyze_rewrites(session, "SELECT * FROM qlo_emp WHERE YEAR(joined) = 2022 AND dept = 3", DB)
    assert any(s.kind == "rewrite" for s in result.suggestions)


def test_a_rewrite_that_mysql_rejects_is_discarded_not_shown(session, monkeypatch):
    bad = Rewrite(["REWRITE_FAKE"], "Broken", "x", sqlglot.parse_one("SELECT no_such_column FROM qlo_emp", read="mysql"),
                  [Change(before="a", after="b")], [])
    monkeypatch.setattr(optimization_service, "generate_rewrites", lambda stmt, catalog: [bad])
    result = analyze_rewrites(session, "SELECT id FROM qlo_emp WHERE dept = 3", DB)
    assert [s for s in result.suggestions if s.kind == "rewrite"] == []
    assert result.discarded[0].rule_code == "REWRITE_FAKE" and "rejected" in result.discarded[0].reason


def test_analysis_changes_nothing(session):
    before = scalar("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qlo_emp'")
    rows = scalar("SELECT COUNT(*) FROM qlo_emp")
    analyze_rewrites(session, "SELECT * FROM qlo_emp WHERE YEAR(joined) = 2022", DB)
    assert scalar("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qlo_emp'") == before
    assert scalar("SELECT COUNT(*) FROM qlo_emp") == rows


def test_advice_is_returned_without_a_rewrite(session):
    result = analyze_rewrites(session, "SELECT id FROM qlo_emp WHERE name LIKE '%99'", DB)
    advice = [s for s in result.suggestions if s.kind == "advice"]
    assert any(a.rule_code == "ADVICE_LEADING_WILDCARD" for a in advice)
    assert all(a.suggested_sql is None and a.id is None for a in advice)


def test_clean_query_gets_no_suggestions(session):
    result = analyze_rewrites(session, "SELECT id FROM qlo_emp WHERE dept = 3", DB)
    assert [s for s in result.suggestions if s.kind == "rewrite"] == []


# ---- equivalence checking safeguards -----------------------------------------------------------------

def save_fake_rewrite(session, original, suggested):
    result = analyze_rewrites(session, original, DB)
    with get_meta_engine().begin() as c:
        res = c.execute(
            text("INSERT INTO optimization_history (query_id, kind, rule_code, original_sql, suggested_sql, explanation) "
                 "VALUES (:q, 'REWRITE', 'TEST_BAD', :o, :s, 'bad rewrite for testing')"),
            {"q": result.query_id, "o": original, "s": suggested})
        return int(res.lastrowid)


def test_a_wrong_rewrite_is_reported_as_a_mismatch_and_stored(session):
    oid = save_fake_rewrite(session, "SELECT id FROM qlo_emp WHERE dept = 3", "SELECT id FROM qlo_emp WHERE dept = 4")
    result = verify_rewrite(session, oid, True)
    assert result.status == "MISMATCH" and "differ" in result.detail and "Only in the original" in result.detail
    assert scalar(f"SELECT equivalence FROM optimization_history WHERE optimization_id = {oid}") == "MISMATCH"


def test_different_columns_are_a_mismatch(session):
    oid = save_fake_rewrite(session, "SELECT id FROM qlo_emp WHERE dept = 3", "SELECT id, dept FROM qlo_emp WHERE dept = 3")
    assert verify_rewrite(session, oid, True).status == "MISMATCH"


def test_oversized_results_are_inconclusive_and_not_stored(session, monkeypatch):
    s = rewrite_for(session, "SELECT * FROM qlo_emp WHERE dept IS NOT NULL", "REWRITE_SELECT_STAR")
    monkeypatch.setattr(optimization_service, "EQUIV_MAX_ROWS", 10)
    result = verify_rewrite(session, s.id, True)
    assert result.status == "INCONCLUSIVE" and "more than 10 rows" in result.detail
    assert scalar(f"SELECT equivalence FROM optimization_history WHERE optimization_id = {s.id}") == "NOT_CHECKED"


def test_verify_needs_explicit_confirmation_and_runs_nothing_without_it(session, monkeypatch):
    s = rewrite_for(session, "SELECT * FROM qlo_emp WHERE dept = 99", "REWRITE_SELECT_STAR")
    monkeypatch.setattr(optimization_service, "_fetch", lambda *a, **k: (_ for _ in ()).throw(AssertionError("ran without confirmation")))
    with pytest.raises(optimization_service.ConfirmationRequired):
        verify_rewrite(session, s.id, confirm=False)


def test_a_verified_result_survives_re_analysis(session):
    sql = "SELECT id FROM qlo_emp WHERE YEAR(joined) = 2021"
    s = rewrite_for(session, sql, "REWRITE_YEAR")
    verify_rewrite(session, s.id, True)
    again = rewrite_for(session, sql, "REWRITE_YEAR")
    assert again.id == s.id and again.equivalence.status == "VERIFIED" and "not a proof" in again.equivalence.detail


# ---- decisions and API ------------------------------------------------------------------------------

def test_approving_a_rewrite_is_recorded_and_runs_nothing(session):
    s = rewrite_for(session, "SELECT id FROM qlo_emp WHERE YEAR(joined) = 2020", "REWRITE_YEAR")
    res = client.post(f"/api/recommendations/{s.id}/decision", json={"decision": "APPROVED"})
    assert res.status_code == 200
    assert rewrite_for(session, "SELECT id FROM qlo_emp WHERE YEAR(joined) = 2020", "REWRITE_YEAR").status == "APPROVED"


def test_analyze_endpoint_and_verify_endpoint(token):
    h = {"X-Session-Token": token}
    sql = "SELECT id FROM qlo_emp WHERE YEAR(joined) = 2022"
    assert client.post("/api/optimizations/analyze", json={"sql": sql}).status_code == 401
    res = client.post("/api/optimizations/analyze", json={"sql": sql, "database": DB}, headers=h)
    assert res.status_code == 200 and "password" not in res.text.lower()
    suggestion = [s for s in res.json()["suggestions"] if s["kind"] == "rewrite"][0]
    assert suggestion["equivalence"]["status"] == "NOT_CHECKED"

    url = f"/api/optimizations/{suggestion['id']}/verify"
    assert client.post(url, json={}).status_code == 401
    refused = client.post(url, json={}, headers=h)
    assert refused.status_code == 409 and refused.json()["requires_confirmation"] is True
    ok = client.post(url, json={"confirm": True}, headers=h)
    assert ok.status_code == 200 and ok.json()["status"] == "VERIFIED"


def test_verify_unknown_or_non_rewrite_ids(token, session):
    h = {"X-Session-Token": token}
    assert client.post("/api/optimizations/999999999/verify", json={"confirm": True}, headers=h).status_code == 404
    rec_id = None
    with get_meta_engine().begin() as c:  # an INDEX-kind row must not be verifiable as a rewrite
        q = analyze_rewrites(session, "SELECT id FROM qlo_emp WHERE dept = 3", DB).query_id
        rec_id = int(c.execute(text("INSERT INTO optimization_history (query_id, kind, rule_code, suggested_sql, explanation) "
                                    "VALUES (:q, 'INDEX', 'X', 'CREATE INDEX i ON t (a)', 'x')"), {"q": q}).lastrowid)
    assert client.post(f"/api/optimizations/{rec_id}/verify", json={"confirm": True}, headers=h).status_code == 404


def test_writes_are_rejected(token, session):
    h = {"X-Session-Token": token}
    res = client.post("/api/optimizations/analyze", json={"sql": "DELETE FROM qlo_emp", "database": DB}, headers=h)
    assert res.status_code == 400 and "SELECT" in res.json()["detail"]
    with pytest.raises(QueryRejected):
        analyze_rewrites(session, "SELECT SLEEP(5)", DB)


def test_history_holds_no_credentials(session):
    analyze_rewrites(session, "SELECT * FROM qlo_emp WHERE YEAR(joined) = 2019", DB)
    with get_meta_engine().connect() as c:
        blob = " ".join(str(r[0]) for r in c.execute(text("SELECT details_json FROM optimization_history WHERE kind = 'REWRITE'")))
    assert settings.meta_db_password not in blob


# ---- result comparison (pure) ---------------------------------------------------------------------

def test_numbers_compare_by_value_not_by_python_type():
    r = compare_result_sets(["v"], [(1,), (Decimal("2.50"),), (3.0,)], ["v"], [(Decimal("1.00"),), (2.5,), (3,)], False)
    assert r.status == "VERIFIED"


def test_nulls_dates_and_bytes():
    rows = [(None, datetime.date(2024, 1, 2), b"\x01"), (None, datetime.datetime(2024, 1, 2, 3, 4, 5), None)]
    assert compare_result_sets(["a", "b", "c"], rows, ["a", "b", "c"], list(reversed(rows)), False).status == "VERIFIED"
    assert compare_result_sets(["a"], [(None,)], ["a"], [("",)], False).status == "MISMATCH"  # NULL is not an empty string
    assert compare_result_sets(["a"], [(1,)], ["a"], [("1x",)], False).status == "MISMATCH"


def test_duplicate_rows_are_counted():
    assert compare_result_sets(["a"], [(1,), (1,)], ["a"], [(1,)], False).status == "MISMATCH"


def test_order_is_reported_for_order_by_queries():
    same = compare_result_sets(["a"], [(1,), (2,)], ["a"], [(1,), (2,)], True)
    assert "Row order is identical" in same.detail
    swapped = compare_result_sets(["a"], [(1,), (2,)], ["a"], [(2,), (1,)], True)
    assert swapped.status == "VERIFIED" and "order differs" in swapped.detail
    assert "not compared" in compare_result_sets(["a"], [(1,)], ["a"], [(1,)], False).detail


def test_column_names_must_match_ignoring_case():
    assert compare_result_sets(["Id"], [(1,)], ["id"], [(1,)], False).status == "VERIFIED"
    assert compare_result_sets(["id"], [(1,)], ["name"], [(1,)], False).status == "MISMATCH"
