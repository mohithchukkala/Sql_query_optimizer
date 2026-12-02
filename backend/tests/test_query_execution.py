"""Execution tests. The metadata database acts as the target (no extra credentials needed)."""
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.database.config import settings
from app.database.session_store import add_session, remove_session
from app.main import app
from app.services import connection_service
from app.schemas.connection import ConnectionRequest
from app.services.query_executor import QueryFailed, QueryRejected, execute_select

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import init_meta  # noqa: E402

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
client = TestClient(app)
DB = settings.meta_db_name


def creds():
    return {"host": settings.meta_db_host, "port": settings.meta_db_port, "username": settings.meta_db_user,
            "password": settings.meta_db_password, "database": DB}


@pytest.fixture(scope="module", autouse=True)
def tables():
    init_meta.main()


@pytest.fixture()
def session():
    s = connection_service.open_session(ConnectionRequest(**creds()))
    token = add_session(s)
    yield s
    remove_session(token)


@pytest.fixture()
def token():
    t = client.post("/api/connections/connect", json=creds()).json()["session_token"]
    yield t
    client.post("/api/connections/disconnect", headers={"X-Session-Token": t})


def test_select_returns_real_rows_and_timing(session):
    res = execute_select(session, "SELECT setting_key, setting_value FROM app_settings ORDER BY setting_key", DB)
    assert res.columns == ["setting_key", "setting_value"]
    assert ["slow_threshold_ms", "500"] in res.rows
    assert res.truncated is False
    assert res.elapsed_ms > 0


def test_percent_signs_are_not_treated_as_parameters(session):
    res = execute_select(session, "SELECT 'a%b' AS x FROM app_settings WHERE setting_key LIKE '%threshold%'", DB)
    assert res.rows == [["a%b"]]


def test_row_cap_truncates_at_server(session):
    sql = "SELECT a.COLUMN_NAME FROM information_schema.COLUMNS a, information_schema.COLUMNS b"
    res = execute_select(session, sql, DB, max_rows=5)
    assert res.row_count == 5
    assert res.truncated is True


def test_limit_setting_does_not_leak_to_next_query(session):
    execute_select(session, "SELECT * FROM app_settings", DB, max_rows=1)
    res = execute_select(session, "SELECT * FROM app_settings", DB, max_rows=100)
    assert res.row_count >= 3 and res.truncated is False


def test_timeout_stops_slow_query(session):
    heavy = "SELECT COUNT(*) FROM " + ", ".join(f"information_schema.COLUMNS c{i}" for i in range(6))
    with pytest.raises(QueryFailed) as e:
        execute_select(session, heavy, DB, timeout_s=1)
    assert "1s limit" in str(e.value)


def test_write_statements_rejected_before_reaching_mysql(session):
    for sql in ["DELETE FROM app_settings", "DROP TABLE app_settings", "UPDATE app_settings SET setting_value='x'"]:
        with pytest.raises(QueryRejected):
            execute_select(session, sql, DB)
    assert execute_select(session, "SELECT COUNT(*) FROM app_settings", DB).rows[0][0] >= 3


def test_mysql_errors_are_translated(session):
    with pytest.raises(QueryFailed) as e:
        execute_select(session, "SELECT * FROM table_that_does_not_exist", DB)
    assert e.value.code == 1146
    with pytest.raises(QueryFailed) as e:
        execute_select(session, "SELECT no_such_column FROM app_settings", DB)
    assert e.value.code == 1054


def test_unknown_or_system_database_rejected(session):
    with pytest.raises(ValueError):
        execute_select(session, "SELECT 1", "mysql")
    with pytest.raises(ValueError):
        execute_select(session, "SELECT 1", "no_such_db_xyz")


def test_database_name_with_backtick_cannot_inject(session):
    with pytest.raises(ValueError):
        execute_select(session, "SELECT 1", "x`; DROP TABLE app_settings; --")


# ---- API level -------------------------------------------------------------

def test_parse_endpoint_needs_no_session_and_returns_structure():
    body = client.post("/api/query/parse", json={"sql": "SELECT * FROM employees WHERE department_id = 10"}).json()
    assert body["ok"] is True
    assert body["parsed"]["tables"][0]["name"] == "employees"
    assert body["parsed"]["select_star"] is True
    assert body["validation"]["executable"] is True


def test_parse_endpoint_reports_syntax_error_position():
    body = client.post("/api/query/parse", json={"sql": "SELECT *\nFROM"}).json()
    assert body["ok"] is False
    assert body["syntax_errors"][0]["line"] is not None
    assert body["validation"]["executable"] is False


def test_execute_requires_session():
    assert client.post("/api/query/execute", json={"sql": "SELECT 1"}).status_code == 401


def test_execute_endpoint_success(token):
    res = client.post("/api/query/execute", json={"sql": "SELECT * FROM app_settings", "database": DB},
                      headers={"X-Session-Token": token})
    assert res.status_code == 200
    body = res.json()
    assert body["row_count"] >= 3
    assert body["limits"]["max_rows"] == settings.max_result_rows
    assert "wall-clock" in body["elapsed_note"].lower()


def test_execute_endpoint_rejects_destructive_sql(token):
    res = client.post("/api/query/execute", json={"sql": "DROP TABLE app_settings", "database": DB},
                      headers={"X-Session-Token": token})
    assert res.status_code == 400
    assert "SELECT" in res.json()["detail"]


def test_execute_endpoint_mysql_error_is_400(token):
    res = client.post("/api/query/execute", json={"sql": "SELECT * FROM nope_nope", "database": DB},
                      headers={"X-Session-Token": token})
    assert res.status_code == 400
    assert "1146" in res.json()["detail"]


def test_limits_endpoint():
    body = client.get("/api/query/limits").json()
    assert body["max_rows"] == settings.max_result_rows
    assert body["timeout_seconds"] == settings.query_timeout_seconds
