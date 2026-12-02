"""Cross-cutting safety checks that no single feature test covers.

1. Every route is classified: needs a connection (401 without one) or is deliberately open. A new route fails this
   test until somebody decides which.
2. Only SELECT is accepted on every path that takes SQL from the browser; the statements used here target a table that
   does not exist, so even a bug would change nothing.
3. The password never comes back in a response, not even for a failed connection, and is never saved.
4. The normal analysis flow sends nothing but read statements to the connected database.
"""
import re

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, text
from sqlalchemy.engine import Engine

from app.database.config import settings
from app.database.meta import get_meta_engine
from app.main import app

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
DB = settings.meta_db_name
client = TestClient(app)

NEEDS_CONNECTION = {
    ("get", "/api/connections/current"),
    ("get", "/api/schema/databases"),
    ("get", "/api/schema/tables"),
    ("get", "/api/schema/tables/{table}"),
    ("post", "/api/query/execute"),
    ("post", "/api/analyze/plan"),
    ("post", "/api/analyze/explain-analyze"),
    ("post", "/api/recommendations/indexes"),
    ("post", "/api/optimizations/analyze"),
    ("post", "/api/optimizations/{optimization_id}/verify"),
    ("post", "/api/benchmarks/run"),
    ("get", "/api/simulator/preview"),
    ("post", "/api/simulator/run"),
    ("post", "/api/simulator/drop"),
}
# Open on purpose: they read QueryLens's own saved data, take credentials to open a connection, or only parse text.
OPEN = {
    ("get", "/api/health"),
    ("post", "/api/connections/test"),
    ("post", "/api/connections/connect"),
    ("post", "/api/connections/disconnect"),
    ("get", "/api/query/limits"),
    ("post", "/api/query/parse"),
    ("post", "/api/recommendations/{optimization_id}/decision"),
    ("get", "/api/benchmarks/candidates"),
    ("get", "/api/benchmarks"),
    ("get", "/api/benchmarks/{benchmark_id}"),
    ("get", "/api/history"),
    ("get", "/api/history/filters"),
    ("get", "/api/history/{query_id}"),
    ("get", "/api/dashboard"),
    ("get", "/api/slow-queries"),
    ("put", "/api/slow-queries/threshold"),
    ("get", "/api/simulator/candidates"),
}


def all_routes():
    spec = client.get("/openapi.json").json()
    return {(m, p) for p, ops in spec["paths"].items() for m in ops}


def creds():
    return {"host": settings.meta_db_host, "port": settings.meta_db_port, "username": settings.meta_db_user,
            "password": settings.meta_db_password, "database": DB}


@pytest.fixture()
def token():
    t = client.post("/api/connections/connect", json=creds()).json()["session_token"]
    yield t
    client.post("/api/connections/disconnect", headers={"X-Session-Token": t})


def test_every_route_is_classified():
    assert NEEDS_CONNECTION.isdisjoint(OPEN)
    assert all_routes() == NEEDS_CONNECTION | OPEN


@pytest.mark.parametrize("method,path", sorted(NEEDS_CONNECTION))
def test_routes_that_touch_the_database_refuse_without_a_connection(method, path):
    url = path.format(table="t", optimization_id=1)
    body = {"sql": "SELECT 1", "database": DB, "optimization_id": 1, "confirm": True}
    for headers in ({}, {"X-Session-Token": "not-a-real-token"}):
        r = client.request(method.upper(), url, json=body if method == "post" else None, headers=headers)
        assert r.status_code == 401, (method, path, headers, r.status_code, r.text[:200])


HARMLESS_TARGET = "qlm_does_not_exist"
NOT_SELECT = [
    f"DELETE FROM {HARMLESS_TARGET}",
    f"UPDATE {HARMLESS_TARGET} SET a = 1",
    f"INSERT INTO {HARMLESS_TARGET} (a) VALUES (1)",
    f"DROP TABLE {HARMLESS_TARGET}",
    f"TRUNCATE TABLE {HARMLESS_TARGET}",
    f"ALTER TABLE {HARMLESS_TARGET} ADD COLUMN b INT",
    f"CREATE INDEX qlm_i ON {HARMLESS_TARGET} (a)",
    f"CREATE TABLE {HARMLESS_TARGET} (a INT)",
    f"SELECT 1; DROP TABLE {HARMLESS_TARGET}",
    f"SELECT 1; DELETE FROM {HARMLESS_TARGET}",
    f"SELECT a FROM {HARMLESS_TARGET} INTO OUTFILE 'qlm.txt'",
    "SET GLOBAL max_connections = 1",
    "GRANT ALL ON *.* TO 'qlm'@'%'",
    "CALL qlm_proc()",
]
SQL_PATHS = ["/api/query/execute", "/api/analyze/plan", "/api/analyze/explain-analyze",
             "/api/recommendations/indexes", "/api/optimizations/analyze"]


@pytest.mark.parametrize("path", SQL_PATHS)
def test_only_select_is_accepted_on_every_sql_path(token, path):
    for sql in NOT_SELECT:
        r = client.post(path, json={"sql": sql, "database": DB, "confirm": True}, headers={"X-Session-Token": token})
        assert r.status_code == 400, (path, sql, r.status_code, r.text[:200])
    with get_meta_engine().connect() as c:
        assert c.execute(text("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_NAME = :t"),
                         {"t": HARMLESS_TARGET}).scalar() == 0


def test_the_password_is_never_returned_or_saved(token):
    pw = settings.meta_db_password
    assert pw
    seen = []

    def check(r):
        seen.append(r.text)
        assert pw not in r.text

    h = {"X-Session-Token": token}
    check(client.post("/api/connections/connect", json=creds()))
    check(client.post("/api/connections/test", json=creds()))
    check(client.get("/api/connections/current", headers=h))
    check(client.get("/api/schema/databases", headers=h))
    check(client.get("/api/schema/tables", headers=h))
    check(client.post("/api/query/execute", json={"sql": "SELECT 1 AS a", "database": DB}, headers=h))
    check(client.post("/api/query/execute", json={"sql": "SELECT nope FROM app_settings", "database": DB}, headers=h))
    check(client.get("/api/history"))
    check(client.get("/api/dashboard"))
    # A failed login must not echo what was typed.
    bad = dict(creds(), password=pw + "x")
    check(client.post("/api/connections/test", json=bad))
    check(client.post("/api/connections/connect", json=bad))
    assert seen
    # Compared in Python, so a failure can name the table without printing the password in a query.
    leaked = []
    with get_meta_engine().connect() as c:
        for table in ("database_connections", "query_history", "optimization_history", "performance_metrics",
                      "app_settings"):
            for row in c.execute(text(f"SELECT * FROM {table}")).all():
                if any(pw in str(value) for value in row):
                    leaked.append(table)
                    break
    assert leaked == []


def test_the_normal_flow_sends_only_read_statements_to_the_connected_database(token):
    statements: list[str] = []
    meta = get_meta_engine()

    def record(conn, cursor, statement, parameters, context, executemany):
        if conn.engine is not meta:  # QueryLens's own bookkeeping goes through the metadata engine
            statements.append(statement)

    event.listen(Engine, "before_cursor_execute", record)
    try:
        h = {"X-Session-Token": token}
        sql = "SELECT setting_key, setting_value FROM app_settings WHERE setting_key = 'slow_threshold_ms'"
        body = {"sql": sql, "database": DB}
        assert client.post("/api/query/execute", json=body, headers=h).status_code == 200
        assert client.post("/api/analyze/plan", json=body, headers=h).status_code == 200
        assert client.post("/api/analyze/explain-analyze", json=dict(body, confirm=True), headers=h).status_code == 200
        assert client.post("/api/recommendations/indexes", json=body, headers=h).status_code == 200
        assert client.post("/api/optimizations/analyze", json=body, headers=h).status_code == 200
        assert client.get("/api/schema/tables", headers=h).status_code == 200
    finally:
        event.remove(Engine, "before_cursor_execute", record)

    assert statements, "the listener saw nothing, so this test proves nothing"
    write = re.compile(r"^\s*(CREATE|DROP|ALTER|TRUNCATE|INSERT|UPDATE|DELETE|REPLACE|GRANT|REVOKE|RENAME|CALL)\b", re.I)
    offenders = [s for s in statements if write.match(s)]
    assert offenders == []
