"""Index recommendation tests against a real MySQL server.

Fixture tables (qlr_*) live in the metadata database with 20,000 real rows and are dropped afterwards,
together with the history rows the tests create. Every statistic and plan comes from MySQL.
"""
import pytest
import sqlglot
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.config import settings
from app.database.meta import get_meta_engine
from app.database.session_store import add_session, remove_session
from app.main import app
from app.schemas.connection import ConnectionRequest
from app.services import connection_service
from app.services.query_executor import QueryRejected
from app.services.recommendation_service import analyze_for_indexes

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
DB = settings.meta_db_name
client = TestClient(app)
DIGITS = " UNION ".join(f"SELECT {i} AS i" for i in range(10))
ROWS = 20_000


def clear_history():
    """Remove the history rows these tests create (optimization_history rows go with them via ON DELETE CASCADE)."""
    with get_meta_engine().begin() as c:
        c.execute(text("DELETE FROM query_history WHERE query_text LIKE :p"), {"p": "%qlr\\_%"})


@pytest.fixture(scope="module")
def tables():
    eng = get_meta_engine()
    clear_history()
    with eng.begin() as c:
        c.exec_driver_sql("DROP TABLE IF EXISTS qlr_orders")
        c.exec_driver_sql("DROP TABLE IF EXISTS qlr_customers")
        c.exec_driver_sql("CREATE TABLE qlr_customers (id INT PRIMARY KEY, city VARCHAR(20))")
        c.exec_driver_sql(
            "CREATE TABLE qlr_orders (id INT AUTO_INCREMENT PRIMARY KEY, customer_id INT, status VARCHAR(10), "
            "amount INT, d DATE, note VARCHAR(30))"
        )
        c.exec_driver_sql(
            f"INSERT INTO qlr_customers SELECT n, CONCAT('c', MOD(n, 8)) FROM "
            f"(SELECT a.i*10 + b.i + 1 AS n FROM ({DIGITS}) a, ({DIGITS}) b) x"
        )
        c.exec_driver_sql(
            "INSERT INTO qlr_orders (customer_id, status, amount, d, note) "
            "SELECT 1 + MOD(t.n * 7919, 100), ELT(1 + MOD(t.n, 4), 'NEW', 'PAID', 'SHIPPED', 'DONE'), MOD(t.n, 997), "
            "DATE_ADD('2024-01-01', INTERVAL MOD(t.n, 365) DAY), CONCAT('note', MOD(t.n, 50)) "
            f"FROM (SELECT a.i*1000 + b.i*100 + c.i*10 + d.i AS n FROM ({DIGITS}) a, ({DIGITS}) b, ({DIGITS}) c, ({DIGITS}) d) t "
            "CROSS JOIN (SELECT 1 UNION SELECT 2) k"
        )
        c.exec_driver_sql("ANALYZE TABLE qlr_orders, qlr_customers")
    yield
    clear_history()
    with eng.begin() as c:
        c.exec_driver_sql("DROP TABLE IF EXISTS qlr_orders")
        c.exec_driver_sql("DROP TABLE IF EXISTS qlr_customers")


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
def customer_index(tables):
    eng = get_meta_engine()
    with eng.begin() as c:
        c.exec_driver_sql("CREATE INDEX idx_qlr_customer ON qlr_orders (customer_id)")
        c.exec_driver_sql("ANALYZE TABLE qlr_orders")
    yield
    with eng.begin() as c:
        c.exec_driver_sql("DROP INDEX idx_qlr_customer ON qlr_orders")


def scalar(sql):
    with get_meta_engine().connect() as c:
        return c.execute(text(sql)).scalar()


def index_names(table="qlr_orders"):
    with get_meta_engine().connect() as c:
        return sorted({r[0] for r in c.execute(text(
            "SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t"), {"t": table})})


def analyze(session, sql):
    return analyze_for_indexes(session, sql, DB)


def cols(rec):
    return [c.name for c in rec.columns]


# ---- recommendations --------------------------------------------------------------------------

def test_unindexed_equality_filter_gets_a_measured_recommendation(session):
    res = analyze(session, "SELECT * FROM qlr_orders WHERE customer_id = 5")
    assert len(res.recommendations) == 1
    r = res.recommendations[0]
    assert (r.table, cols(r)) == ("qlr_orders", ["customer_id"])
    # the evidence is what MySQL really holds
    assert r.evidence.table_rows == ROWS
    assert r.evidence.distinct_values["customer_id"] == scalar("SELECT COUNT(DISTINCT customer_id) FROM qlr_orders")
    assert r.evidence.matched_rows == scalar("SELECT COUNT(*) FROM qlr_orders WHERE customer_id = 5")
    assert r.benefit.rows_before == ROWS and r.benefit.rows_after == r.evidence.matched_rows
    assert r.benefit.level == "high"  # 1% of the table
    assert "full table scan" in r.plan_note or "reads every row" in r.plan_note
    assert res.plan_used is True and "read-only COUNT" in res.stats_note


def test_generated_create_index_is_valid_sql_for_the_right_table(session):
    r = analyze(session, "SELECT * FROM qlr_orders WHERE customer_id = 5").recommendations[0]
    stmt = sqlglot.parse_one(r.create_sql, read="mysql")
    assert stmt.args["kind"] == "INDEX" and stmt.this.args["table"].name == "qlr_orders"


def test_analysis_never_creates_an_index(session):
    before = index_names()
    analyze(session, "SELECT * FROM qlr_orders WHERE customer_id = 5 AND d >= '2024-06-01' ORDER BY d LIMIT 5")
    assert index_names() == before == ["PRIMARY"]


def test_low_selectivity_filter_is_not_recommended(session):
    res = analyze(session, "SELECT * FROM qlr_orders WHERE status = 'NEW'")  # 25% of the table
    assert res.recommendations == []
    s = res.skipped[0]
    assert s.code == "LOW_SELECTIVITY" and "25.0%" in s.reason


def test_small_table_is_not_recommended(session):
    res = analyze(session, "SELECT * FROM qlr_customers WHERE city = 'c1'")
    assert res.recommendations == [] and res.skipped[0].code == "SMALL_TABLE"


def test_composite_index_puts_equality_before_range(session):
    res = analyze(session, "SELECT * FROM qlr_orders WHERE d >= '2024-06-01' AND customer_id = 5")
    r = res.recommendations[0]
    assert cols(r) == ["customer_id", "d"] and r.kind == "composite"
    assert r.evidence.composite_distinct is not None
    assert r.evidence.matched_rows == scalar("SELECT COUNT(*) FROM qlr_orders WHERE d >= '2024-06-01' AND customer_id = 5")


def test_order_by_with_limit_extends_the_index(session):
    res = analyze(session, "SELECT * FROM qlr_orders WHERE customer_id = 5 ORDER BY d LIMIT 10")
    r = res.recommendations[0]
    assert cols(r) == ["customer_id", "d"]
    assert [x.role for x in r.reasons] == ["equality filter", "order by"]


def test_order_by_without_limit_is_not_appended(session):
    res = analyze(session, "SELECT * FROM qlr_orders WHERE customer_id = 5 ORDER BY d")
    assert cols(res.recommendations[0]) == ["customer_id"]


def test_function_on_column_gets_no_index_and_an_explanation(session):
    res = analyze(session, "SELECT * FROM qlr_orders WHERE YEAR(d) = 2024")
    assert res.recommendations == []
    assert any(s.code == "NON_SARGABLE" and "YEAR()" in s.reason for s in res.skipped)


def test_leading_wildcard_gets_no_index(session):
    res = analyze(session, "SELECT * FROM qlr_orders WHERE note LIKE '%7'")
    assert res.recommendations == []
    assert any("wildcard" in s.reason for s in res.skipped)


def test_prefix_like_is_treated_as_a_range(session):
    res = analyze(session, "SELECT * FROM qlr_orders WHERE note LIKE 'note49%'")  # matches 1 of 50 values (2%)
    r = res.recommendations[0]
    assert cols(r) == ["note"] and r.reasons[0].role == "range filter"


# ---- existing indexes ------------------------------------------------------------------------

def test_existing_equivalent_index_is_never_recommended_again(session, customer_index):
    res = analyze(session, "SELECT * FROM qlr_orders WHERE customer_id = 5")
    assert res.recommendations == []
    assert res.skipped[0].code == "ALREADY_INDEXED" and "idx_qlr_customer" in res.skipped[0].reason


def test_existing_prefix_index_means_a_longer_one_supersedes_it(session, customer_index):
    res = analyze(session, "SELECT * FROM qlr_orders WHERE customer_id = 5 AND d >= '2024-06-01'")
    r = res.recommendations[0]
    assert cols(r) == ["customer_id", "d"] and r.supersedes == ["idx_qlr_customer"]


def test_primary_key_lookup_is_not_recommended(session):
    res = analyze(session, "SELECT * FROM qlr_orders WHERE id = 5")
    assert res.recommendations == [] and res.skipped[0].code == "ALREADY_INDEXED"


# ---- joins and subqueries ---------------------------------------------------------------------

def test_join_key_is_recommended_when_the_plan_scans_the_inner_table_repeatedly(session):
    res = analyze(session, "SELECT * FROM qlr_customers c STRAIGHT_JOIN qlr_orders o ON o.customer_id = c.id")
    r = res.recommendations[0]
    assert (r.table, cols(r), r.rule_code) == ("qlr_orders", ["customer_id"], "INDEX_JOIN")
    assert r.plan_note and "join buffer" in r.plan_note


def test_join_key_is_not_recommended_when_the_table_is_read_first(session):
    res = analyze(session, "SELECT * FROM qlr_orders o STRAIGHT_JOIN qlr_customers c ON c.id = o.customer_id")
    assert res.recommendations == []
    assert any(s.code == "JOIN_NOT_REPEATED" for s in res.skipped)


def test_correlated_subquery_lookup_is_recommended(session):
    res = analyze(session, "SELECT c.id FROM qlr_customers c WHERE EXISTS (SELECT 1 FROM qlr_orders o WHERE o.customer_id = c.id)")
    r = res.recommendations[0]
    assert (r.table, cols(r)) == ("qlr_orders", ["customer_id"])
    assert r.reasons[0].role == "equality with an outer-query value"
    assert r.benefit.rows_after == ROWS // 100


# ---- persistence and decisions -----------------------------------------------------------------

def test_recommendations_are_saved_and_decisions_survive_a_rerun(session):
    sql = "SELECT * FROM qlr_orders WHERE customer_id = 7"
    first = analyze(session, sql)
    rec = first.recommendations[0]
    assert first.query_id and rec.id and rec.status == "PROPOSED"

    res = client.post(f"/api/recommendations/{rec.id}/decision", json={"decision": "APPROVED"})
    assert res.status_code == 200 and res.json()["status"] == "APPROVED"

    again = analyze(session, sql).recommendations[0]
    assert again.id == rec.id and again.status == "APPROVED"  # same row, decision kept
    with get_meta_engine().connect() as c:  # re-running updates the same row instead of adding a duplicate
        n = c.execute(text("SELECT COUNT(*) FROM optimization_history WHERE query_id = :q AND suggested_sql = :s"),
                      {"q": first.query_id, "s": rec.create_sql}).scalar()
    assert n == 1

    client.post(f"/api/recommendations/{rec.id}/decision", json={"decision": "REJECTED"})
    assert analyze(session, sql).recommendations[0].status == "REJECTED"
    client.post(f"/api/recommendations/{rec.id}/decision", json={"decision": "PROPOSED"})
    assert analyze(session, sql).recommendations[0].status == "PROPOSED"


def test_approving_does_not_create_the_index(session):
    rec = analyze(session, "SELECT * FROM qlr_orders WHERE customer_id = 8").recommendations[0]
    client.post(f"/api/recommendations/{rec.id}/decision", json={"decision": "APPROVED"})
    assert index_names() == ["PRIMARY"]


def test_decision_endpoint_validation():
    assert client.post("/api/recommendations/999999999/decision", json={"decision": "APPROVED"}).status_code == 404
    assert client.post("/api/recommendations/1/decision", json={"decision": "DROP_EVERYTHING"}).status_code == 422
    assert client.post("/api/recommendations/1/decision", json={}).status_code == 422


def test_applied_recommendations_cannot_be_changed(session):
    rec = analyze(session, "SELECT * FROM qlr_orders WHERE customer_id = 9").recommendations[0]
    with get_meta_engine().begin() as c:
        c.execute(text("UPDATE optimization_history SET status = 'APPLIED' WHERE optimization_id = :i"), {"i": rec.id})
    assert client.post(f"/api/recommendations/{rec.id}/decision", json={"decision": "REJECTED"}).status_code == 409


def test_history_rows_hold_no_credentials(session):
    analyze(session, "SELECT * FROM qlr_orders WHERE customer_id = 10")
    with get_meta_engine().connect() as c:
        blob = " ".join(str(v) for row in c.execute(text(
            "SELECT query_text, parse_json, tables_json FROM query_history WHERE query_text LIKE '%%qlr\\_orders%%'")) for v in row)
        blob += " ".join(str(r[0]) for r in c.execute(text("SELECT details_json FROM optimization_history")))
    assert settings.meta_db_password not in blob


# ---- safety and API ---------------------------------------------------------------------------

@pytest.mark.parametrize("sql", ["DELETE FROM qlr_orders", "DROP TABLE qlr_orders", "SELECT SLEEP(5)", "SELECT 1; DROP TABLE qlr_orders"])
def test_write_and_dangerous_sql_is_rejected(session, sql):
    with pytest.raises(QueryRejected):
        analyze(session, sql)


def test_trailing_semicolon_is_fine(session):
    assert analyze(session, "SELECT * FROM qlr_orders WHERE customer_id = 5;").recommendations


def test_unknown_table_returns_a_note_instead_of_crashing(session):
    res = analyze(session, "SELECT * FROM table_that_is_not_here WHERE a = 1")
    assert res.recommendations == [] and any("not found" in n for n in res.notes)


def test_endpoint_requires_a_session_and_returns_json(token):
    assert client.post("/api/recommendations/indexes", json={"sql": "SELECT 1"}).status_code == 401
    res = client.post("/api/recommendations/indexes", json={"sql": "SELECT * FROM qlr_orders WHERE customer_id = 5", "database": DB},
                      headers={"X-Session-Token": token})
    assert res.status_code == 200
    body = res.json()
    assert body["recommendations"][0]["create_sql"].startswith("CREATE INDEX")
    assert body["recommendations"][0]["id"] is not None and "password" not in res.text.lower()


def test_endpoint_rejects_writes_with_a_clear_message(token):
    res = client.post("/api/recommendations/indexes", json={"sql": "DELETE FROM qlr_orders", "database": DB},
                      headers={"X-Session-Token": token})
    assert res.status_code == 400 and "SELECT" in res.json()["detail"]
