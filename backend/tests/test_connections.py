"""Connection and schema API tests.

They use the metadata database (credentials from backend/.env) as the *target* database, so no
extra setup is needed: it is a real MySQL server with real tables and indexes.
"""
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.database.config import settings
from app.main import app

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import init_meta  # noqa: E402

client = TestClient(app)

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")


def creds(**over):
    base = {
        "host": settings.meta_db_host,
        "port": settings.meta_db_port,
        "username": settings.meta_db_user,
        "password": settings.meta_db_password,
        "database": settings.meta_db_name,
    }
    base.update(over)
    return base


@pytest.fixture(scope="module", autouse=True)
def meta_tables():
    init_meta.main()


@pytest.fixture()
def token():
    res = client.post("/api/connections/connect", json=creds())
    assert res.status_code == 200, res.text
    t = res.json()["session_token"]
    yield t
    client.post("/api/connections/disconnect", headers={"X-Session-Token": t})


def auth(t):
    return {"X-Session-Token": t}


def test_connection_test_success():
    body = client.post("/api/connections/test", json=creds()).json()
    assert body["ok"] is True
    assert body["server_version"].startswith("8.")
    assert body["supports_explain_analyze"] is True


def test_wrong_password_is_reported_without_leaking_it():
    secret = "definitely-wrong-pw-123"
    res = client.post("/api/connections/test", json=creds(password=secret))
    body = res.json()
    assert body["ok"] is False
    assert "Access denied" in body["message"]
    assert secret not in res.text


def test_unreachable_port_fails_cleanly():
    body = client.post("/api/connections/test", json=creds(port=1)).json()
    assert body["ok"] is False
    assert "Cannot reach MySQL" in body["message"]


def test_unknown_database():
    body = client.post("/api/connections/test", json=creds(database="no_such_db_xyz")).json()
    assert body["ok"] is False


def test_connect_response_never_contains_password(token):
    res = client.get("/api/connections/current", headers=auth(token))
    assert res.status_code == 200
    assert settings.meta_db_password not in res.text
    assert "password" not in res.text.lower()


def test_connect_failure_returns_400():
    res = client.post("/api/connections/connect", json=creds(password="nope"))
    assert res.status_code == 400


def test_schema_requires_session():
    assert client.get("/api/schema/tables").status_code == 401
    assert client.get("/api/schema/tables", headers=auth("bogus")).status_code == 401


def test_disconnect_invalidates_token():
    t = client.post("/api/connections/connect", json=creds()).json()["session_token"]
    assert client.post("/api/connections/disconnect", headers=auth(t)).json()["disconnected"] is True
    assert client.get("/api/connections/current", headers=auth(t)).status_code == 401


def test_connect_stores_non_sensitive_details_only(token):
    from sqlalchemy import text
    from app.database.meta import get_meta_engine

    with get_meta_engine().connect() as conn:
        rows = conn.execute(text("SELECT * FROM database_connections")).mappings().all()
    assert rows
    for r in rows:
        assert settings.meta_db_password not in " ".join(str(v) for v in r.values())
        assert "password" not in r.keys()


def test_list_tables_and_databases(token):
    dbs = client.get("/api/schema/databases", headers=auth(token)).json()
    assert settings.meta_db_name in dbs
    assert "mysql" not in dbs
    tables = {t["name"] for t in client.get("/api/schema/tables", headers=auth(token)).json()}
    assert {"query_history", "optimization_history", "performance_metrics", "database_connections", "app_settings"} <= tables


def test_table_structure_and_indexes(token):
    detail = client.get("/api/schema/tables/query_history", headers=auth(token)).json()
    cols = {c["name"]: c for c in detail["columns"]}
    assert cols["query_id"]["key"] == "PRI"
    idx = {i["name"]: i for i in detail["indexes"]}
    assert idx["PRIMARY"]["columns"] == ["query_id"] and idx["PRIMARY"]["unique"] is True
    assert idx["idx_qh_hash"]["columns"] == ["query_hash"]


def test_unknown_table_404(token):
    assert client.get("/api/schema/tables/nope_nope", headers=auth(token)).status_code == 404


def test_system_schema_blocked(token):
    res = client.get("/api/schema/tables", params={"database": "mysql"}, headers=auth(token))
    assert res.status_code == 400


def test_sql_injection_in_table_name_is_inert(token):
    res = client.get("/api/schema/tables/query_history'%20OR%20'1'='1", headers=auth(token))
    assert res.status_code == 404
