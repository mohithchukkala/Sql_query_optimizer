"""Plan analyzer tests against a real MySQL server.

Fixture tables (qlt_*) are created inside the metadata database, filled with 20,000 real rows,
and dropped afterwards. Every plan below is produced by MySQL itself, not hand-written.
"""
import time

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.analyzers.plan_analyzer import parse_tree
from app.database.config import settings
from app.database.meta import get_meta_engine
from app.database.session_store import add_session, remove_session
from app.main import app
from app.schemas.connection import ConnectionRequest
from app.services import connection_service
from app.services.plan_service import ConfirmationRequired, explain_analyze, explain_estimate
from app.services.query_executor import QueryFailed, QueryRejected

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
DB = settings.meta_db_name
client = TestClient(app)

DIGITS = " UNION ".join(f"SELECT {i} AS i" for i in range(10))
ORDERS_ROWS = 20000


def codes(analysis):
    return {f.code for f in analysis.findings}


@pytest.fixture(scope="module")
def fixture_tables():
    eng = get_meta_engine()
    with eng.begin() as c:
        c.exec_driver_sql("DROP TABLE IF EXISTS qlt_orders")
        c.exec_driver_sql("DROP TABLE IF EXISTS qlt_customers")
        c.exec_driver_sql("CREATE TABLE qlt_customers (id INT PRIMARY KEY, city VARCHAR(20))")
        c.exec_driver_sql("CREATE TABLE qlt_orders (id INT AUTO_INCREMENT PRIMARY KEY, customer_id INT, amount INT, d DATE)")
        c.exec_driver_sql(
            f"INSERT INTO qlt_customers SELECT n, CONCAT('c', MOD(n, 8)) FROM "
            f"(SELECT a.i*10 + b.i + 1 AS n FROM ({DIGITS}) a, ({DIGITS}) b) x"
        )
        c.exec_driver_sql(
            "INSERT INTO qlt_orders (customer_id, amount, d) "
            "SELECT 1 + MOD(t.n * 7919, 100), MOD(t.n, 997), DATE_ADD('2024-01-01', INTERVAL MOD(t.n, 365) DAY) "
            f"FROM (SELECT a.i*1000 + b.i*100 + c.i*10 + d.i AS n FROM ({DIGITS}) a, ({DIGITS}) b, ({DIGITS}) c, ({DIGITS}) d) t "
            "CROSS JOIN (SELECT 1 UNION SELECT 2) k"
        )
        c.exec_driver_sql("ANALYZE TABLE qlt_orders, qlt_customers")
    yield
    with eng.begin() as c:
        c.exec_driver_sql("DROP TABLE IF EXISTS qlt_orders")
        c.exec_driver_sql("DROP TABLE IF EXISTS qlt_customers")


@pytest.fixture()
def session(fixture_tables):
    s = connection_service.open_session(ConnectionRequest(
        host=settings.meta_db_host, port=settings.meta_db_port, username=settings.meta_db_user,
        password=settings.meta_db_password, database=DB))
    token = add_session(s)
    yield s
    remove_session(token)


@pytest.fixture()
def token(fixture_tables):
    t = client.post("/api/connections/connect", json={
        "host": settings.meta_db_host, "port": settings.meta_db_port, "username": settings.meta_db_user,
        "password": settings.meta_db_password, "database": DB}).json()["session_token"]
    yield t
    client.post("/api/connections/disconnect", headers={"X-Session-Token": t})


@pytest.fixture()
def customer_index(fixture_tables):
    eng = get_meta_engine()
    with eng.begin() as c:
        c.exec_driver_sql("CREATE INDEX idx_qlt_customer ON qlt_orders (customer_id)")
        c.exec_driver_sql("ANALYZE TABLE qlt_orders")
    yield
    with eng.begin() as c:
        c.exec_driver_sql("DROP INDEX idx_qlt_customer ON qlt_orders")


# ---- tree parser (format fixtures) ----------------------------------------------------

SAMPLE_TREE = """-> Nested loop inner join  (cost=8903 rows=1973) (actual time=7.33..8.55 rows=200 loops=1)
    -> Table scan on o  (cost=1997 rows=19731) (actual time=0.188..3.45 rows=20000 loops=1)
    -> Filter: (c.city = 'c3')  (cost=0.25 rows=0.1) (actual time=149e-6..149e-6 rows=0.01 loops=20000)
        -> Single-row index lookup on c using PRIMARY (id=o.customer_id)  (cost=0.25 rows=1) (never executed)
"""


def test_tree_parser_structure_and_numbers():
    nodes = parse_tree(SAMPLE_TREE)
    assert [n.depth for n in nodes] == [0, 1, 1, 2]
    assert [n.parent for n in nodes] == [None, 0, 0, 2]
    assert nodes[0].kind == "JOIN" and nodes[0].actual_ms == 8.55 and nodes[0].est_cost == 8903
    assert nodes[1].kind == "TABLE_SCAN" and nodes[1].table == "o" and "full_table_scan" in nodes[1].flags
    assert nodes[2].actual_first_row_ms == pytest.approx(149e-6) and nodes[2].loops == 20000
    assert nodes[3].kind == "INDEX_LOOKUP" and nodes[3].index == "PRIMARY" and nodes[3].never_executed
    assert nodes[3].actual_rows is None


# ---- estimate mode ------------------------------------------------------------------------

def test_unindexed_filter_is_reported_as_full_scan(session):
    a = explain_estimate(session, "SELECT * FROM qlt_orders WHERE customer_id = 5", DB)
    t = a.tables[0]
    assert (t.table, t.access_type, t.key) == ("qlt_orders", "ALL", None)
    assert t.est_rows_examined_per_scan == pytest.approx(ORDERS_ROWS, rel=0.2)
    assert "FULL_TABLE_SCAN" in codes(a)
    assert a.summary.full_table_scans == ["qlt_orders"] and a.summary.uses_index is False
    assert "customer_id" in t.attached_condition and "`querylens_meta`." not in t.attached_condition
    assert any("Reads every row" in s.text for s in a.explanation)


def test_estimate_mode_does_not_report_actual_numbers(session):
    a = explain_estimate(session, "SELECT * FROM qlt_orders WHERE customer_id = 5", DB)
    assert a.mode == "estimate" and a.actual is None
    assert all(n.actual_ms is None and n.actual_rows is None for n in a.tree)
    assert "NOT run" in " ".join(a.notes)
    assert "NOT seconds" in a.estimated.query_cost_note


def test_index_changes_plan_from_scan_to_lookup(session, customer_index):
    a = explain_estimate(session, "SELECT * FROM qlt_orders WHERE customer_id = 5", DB)
    t = a.tables[0]
    assert t.access_type == "ref" and t.key == "idx_qlt_customer"
    assert "FULL_TABLE_SCAN" not in codes(a) and "INDEX_USED" in codes(a)
    assert t.est_rows_examined_per_scan < ORDERS_ROWS / 10
    assert a.summary.indexes_used == ["qlt_orders.idx_qlt_customer"]


def test_join_uses_primary_key_lookup(session):
    a = explain_estimate(
        session, "SELECT o.id, c.city FROM qlt_orders o JOIN qlt_customers c ON c.id = o.customer_id", DB)
    by_table = {t.table: t for t in a.tables}
    assert by_table["c"].access_type == "eq_ref" and by_table["c"].key == "PRIMARY"
    assert by_table["c"].est_loops > 1  # repeated once per outer row
    assert a.summary.join_count == 1
    assert a.estimated.rows_examined > ORDERS_ROWS  # outer scan plus repeated lookups


def test_sort_without_index_is_flagged_even_with_group_by(session):
    a = explain_estimate(session, "SELECT * FROM qlt_orders ORDER BY amount DESC LIMIT 5", DB)
    assert "FILESORT" in codes(a) and a.summary.uses_filesort
    g = explain_estimate(session, "SELECT customer_id, COUNT(*) FROM qlt_orders GROUP BY customer_id ORDER BY customer_id", DB)
    assert "FILESORT" in codes(g) and "TEMPORARY_TABLE" in codes(g)
    assert any("filesort" in s.text for s in g.explanation)


def test_function_on_column_and_leading_wildcard_findings(session):
    a = explain_estimate(session, "SELECT * FROM qlt_orders WHERE YEAR(d) = 2024", DB)
    assert "FUNCTION_ON_COLUMN" in codes(a)
    b = explain_estimate(session, "SELECT * FROM qlt_customers WHERE city LIKE '%3'", DB)
    assert "LEADING_WILDCARD" in codes(b)


def test_small_table_scan_is_not_alarming(session):
    a = explain_estimate(session, "SELECT * FROM qlt_customers WHERE city = 'c1'", DB)
    assert "SMALL_TABLE_SCAN" in codes(a) and "FULL_TABLE_SCAN" not in codes(a)


def test_findings_are_sorted_most_severe_first(session):
    a = explain_estimate(session, "SELECT * FROM qlt_orders WHERE YEAR(d) = 2024 ORDER BY amount", DB)
    order = {"high": 0, "medium": 1, "low": 2, "ok": 3}
    ranks = [order[f.severity] for f in a.findings]
    assert ranks == sorted(ranks) and a.findings[0].severity == "high"


def test_plan_trees_are_valid_single_rooted_trees(session, customer_index):
    """The Phase 6 diagram relies on this: real plans must always form one tree with consistent parents."""
    queries = [
        "SELECT * FROM qlt_orders WHERE customer_id = 5",
        "SELECT o.id, c.city FROM qlt_orders o JOIN qlt_customers c ON c.id = o.customer_id WHERE c.city = 'c3'",
        "SELECT customer_id, COUNT(*) FROM qlt_orders GROUP BY customer_id ORDER BY customer_id",
        "SELECT id FROM qlt_customers WHERE id IN (SELECT customer_id FROM qlt_orders WHERE amount > 990)",
        "SELECT * FROM qlt_orders ORDER BY amount DESC LIMIT 5",
    ]
    for sql in queries:
        for a in (explain_estimate(session, sql, DB), explain_analyze(session, sql, DB)):
            tree = a.tree
            assert [n.id for n in tree] == list(range(len(tree))), sql
            assert [n.id for n in tree if n.parent is None] == [0], sql
            for n in tree:
                if n.parent is not None:
                    assert n.parent < n.id and tree[n.parent].depth == n.depth - 1, sql
                    assert tree[n.parent].id == n.parent
            if a.mode == "analyze":
                assert tree[0].actual_rows is not None  # the root always reports measured rows


def test_query_without_tables(session):
    a = explain_estimate(session, "SELECT 1", DB)
    assert a.tables == [] and a.estimated.rows_examined is None


# ---- EXPLAIN ANALYZE ---------------------------------------------------------------------

def count_rows(sql):
    with get_meta_engine().connect() as c:
        return c.execute(text(sql)).scalar()


def test_analyze_reports_measured_rows_matching_reality(session):
    a = explain_analyze(session, "SELECT * FROM qlt_orders WHERE customer_id = 5", DB)
    assert a.mode == "analyze" and a.actual is not None
    assert a.actual.rows_read_from_tables == ORDERS_ROWS  # a full scan really read every row
    assert a.actual.rows_returned == count_rows("SELECT COUNT(*) FROM qlt_orders WHERE customer_id = 5")
    assert a.actual.time_ms > 0 and a.actual.explain_analyze_wall_ms >= a.actual.time_ms
    # estimates and actuals stay separate fields
    assert a.estimated.rows_examined != a.actual.rows_read_from_tables or a.estimated.query_cost is not None
    assert "estimate" in a.actual.time_note.lower() or "measured" in a.actual.time_note.lower()


def test_analyze_with_index_reads_far_fewer_rows(session, customer_index):
    a = explain_analyze(session, "SELECT * FROM qlt_orders WHERE customer_id = 5", DB)
    assert a.actual.rows_read_from_tables < ORDERS_ROWS / 10
    assert a.actual.rows_returned == count_rows("SELECT COUNT(*) FROM qlt_orders WHERE customer_id = 5")


def test_analyze_join_sums_rows_over_loops(session):
    a = explain_analyze(session, "SELECT o.id, c.city FROM qlt_orders o JOIN qlt_customers c ON c.id = o.customer_id", DB)
    assert a.actual.rows_read_from_tables >= ORDERS_ROWS + ORDERS_ROWS * 0.99  # outer scan + one lookup per row
    lookup = [n for n in a.tree if n.kind == "INDEX_LOOKUP"][0]
    assert lookup.loops == ORDERS_ROWS


def test_analyze_does_not_change_data(session):
    before = count_rows("SELECT COUNT(*) FROM qlt_orders")
    explain_analyze(session, "SELECT * FROM qlt_orders", DB)
    assert count_rows("SELECT COUNT(*) FROM qlt_orders") == before


def test_expensive_query_requires_confirmation(session):
    with pytest.raises(ConfirmationRequired) as e:
        explain_analyze(session, "SELECT * FROM qlt_orders", DB, row_limit=100)
    assert e.value.gate.needs_confirmation and e.value.gate.estimated_rows_examined > 100
    assert explain_analyze(session, "SELECT * FROM qlt_orders", DB, confirm=True, row_limit=100).mode == "analyze"


def test_cheap_query_needs_no_confirmation(session):
    a = explain_estimate(session, "SELECT * FROM qlt_customers", DB)
    assert a.gate.needs_confirmation is False and a.gate.analyze_available is True


def test_analyze_respects_timeout(session):
    # SUM over a 3-way cross join (8e12 rows) cannot be shortcut by the optimizer, unlike COUNT(*)
    heavy = "SELECT SUM(a.id + b.id + c.id) FROM qlt_orders a, qlt_orders b, qlt_orders c"
    start = time.perf_counter()
    with pytest.raises(QueryFailed) as e:
        explain_analyze(session, heavy, DB, confirm=True, timeout_s=1)
    assert "1s limit" in str(e.value)
    assert time.perf_counter() - start < 15


@pytest.mark.parametrize("sql", ["DELETE FROM qlt_orders", "DROP TABLE qlt_orders", "EXPLAIN SELECT 1", "SELECT SLEEP(5)"])
def test_non_select_and_dangerous_sql_rejected(session, sql):
    with pytest.raises(QueryRejected):
        explain_estimate(session, sql, DB)
    with pytest.raises(QueryRejected):
        explain_analyze(session, sql, DB, confirm=True)


def test_mysql_error_is_translated(session):
    with pytest.raises(QueryFailed) as e:
        explain_estimate(session, "SELECT * FROM no_such_table_xyz", DB)
    assert e.value.code == 1146


# ---- API ---------------------------------------------------------------------------------

def test_plan_endpoint_requires_session():
    assert client.post("/api/analyze/plan", json={"sql": "SELECT 1"}).status_code == 401
    assert client.post("/api/analyze/explain-analyze", json={"sql": "SELECT 1"}).status_code == 401


def test_plan_endpoint_returns_structured_plan(token):
    res = client.post("/api/analyze/plan", json={"sql": "SELECT * FROM qlt_orders WHERE customer_id = 5", "database": DB},
                      headers={"X-Session-Token": token})
    assert res.status_code == 200
    body = res.json()
    assert body["mode"] == "estimate" and body["tables"][0]["access_type"] == "ALL"
    assert body["gate"]["analyze_available"] is True
    assert body["tree"][-1]["kind"] == "TABLE_SCAN"
    assert "password" not in res.text.lower()


def test_analyze_endpoint_confirmation_flow(token, monkeypatch):
    from app.services import plan_service
    monkeypatch.setattr(plan_service, "get_int_setting", lambda key, default: 100)
    headers = {"X-Session-Token": token}
    payload = {"sql": "SELECT * FROM qlt_orders", "database": DB}
    res = client.post("/api/analyze/explain-analyze", json=payload, headers=headers)
    assert res.status_code == 409
    body = res.json()
    assert body["requires_confirmation"] is True and body["gate"]["threshold_rows"] == 100
    res = client.post("/api/analyze/explain-analyze", json={**payload, "confirm": True}, headers=headers)
    assert res.status_code == 200 and res.json()["mode"] == "analyze"


def test_analyze_endpoint_rejects_writes(token):
    res = client.post("/api/analyze/explain-analyze", json={"sql": "DELETE FROM qlt_orders", "database": DB, "confirm": True},
                      headers={"X-Session-Token": token})
    assert res.status_code == 400 and "SELECT" in res.json()["detail"]
