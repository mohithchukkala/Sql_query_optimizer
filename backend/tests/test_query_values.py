"""How MySQL values and errors reach the browser.

A result row must always be valid JSON whatever the column type is, and a MySQL error must always become a short,
honest message. Both are pure functions, so most of this needs no database; one test runs the real types end to end.
"""
import datetime
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import DBAPIError

from app.database.config import settings
from app.main import app
from app.services.query_executor import _json_value, check_database, translate_db_error


@pytest.mark.parametrize("value,expected", [
    (None, None), (True, True), (7, 7), (1.5, 1.5), ("text", "text"),
    (Decimal("12.50"), "12.50"),  # a string, so no precision is lost in JSON
    (datetime.datetime(2026, 11, 2, 10, 11, 12), "2026-11-02 10:11:12"),
    (datetime.date(2026, 11, 2), "2026-11-02"),
    (datetime.time(10, 11, 12), "10:11:12"),
    (datetime.timedelta(hours=26, minutes=5), "1 day, 2:05:00"),
    (b"caf\xc3\xa9", "café"),
    (bytearray(b"abc"), "abc"),
    (b"\xff\x00", "base64:/wA="),  # not text: never guessed, never dropped
    ({1, 2}, "{1, 2}"),
])
def test_every_value_becomes_something_json_can_carry(value, expected):
    assert _json_value(value) == expected


def mysql_error(code, message="boom"):
    return DBAPIError("SELECT 1", {}, Exception(code, message))


def test_a_timeout_says_it_hit_the_time_limit_and_carries_the_limit():
    for code in (3024, 1317):
        failed = translate_db_error(mysql_error(code), 10)
        assert "longer than the 10s limit" in str(failed)
        assert failed.timeout_s == 10 and failed.code == code


def test_a_permission_error_is_called_one():
    for code in (1142, 1143):
        assert str(translate_db_error(mysql_error(code, "SELECT command denied"), 10)).startswith("Permission denied: SELECT command denied")


def test_any_other_mysql_error_keeps_its_code_and_message_and_is_not_a_timeout():
    failed = translate_db_error(mysql_error(1054, "Unknown column 'x'"), 10)
    assert str(failed) == "MySQL error 1054: Unknown column 'x'"
    assert failed.timeout_s is None


def test_an_error_without_a_mysql_code_still_gives_a_message():
    failed = translate_db_error(DBAPIError("SELECT 1", {}, Exception("connection reset")), 10)
    assert "MySQL error" in str(failed) and "connection reset" in str(failed)
    assert failed.code is None


pytestmark_db = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")


@pytestmark_db
def test_a_database_the_user_cannot_see_is_refused():
    from app.database.session_store import add_session, remove_session
    from app.schemas.connection import ConnectionRequest
    from app.services import connection_service
    s = connection_service.open_session(ConnectionRequest(
        host=settings.meta_db_host, port=settings.meta_db_port, username=settings.meta_db_user,
        password=settings.meta_db_password, database=settings.meta_db_name))
    token = add_session(s)
    try:
        with pytest.raises(ValueError, match="not available to this user"):
            check_database(s, "qlv_no_such_database")
        assert check_database(s, settings.meta_db_name) == settings.meta_db_name
    finally:
        remove_session(token)


@pytestmark_db
def test_real_mysql_types_come_back_as_valid_json_through_the_api():
    client = TestClient(app)
    token = client.post("/api/connections/connect", json={
        "host": settings.meta_db_host, "port": settings.meta_db_port, "username": settings.meta_db_user,
        "password": settings.meta_db_password, "database": settings.meta_db_name}).json()["session_token"]
    try:
        sql = ("SELECT CAST('12.50' AS DECIMAL(10,2)) AS d, CAST('2026-11-02' AS DATE) AS dt, "
               "CAST('2026-11-02 10:11:12' AS DATETIME) AS dtm, CAST('10:11:12' AS TIME) AS t, UNHEX('FF00') AS b, "
               "'héllo' AS s, NULL AS n, 1 = 1 AS flag, 0.1 + 0.2 AS exact")
        r = client.post("/api/query/execute", json={"sql": sql, "database": settings.meta_db_name}, headers={"X-Session-Token": token})
        assert r.status_code == 200, r.text
        body = r.json()
        row = dict(zip(body["columns"], body["rows"][0]))
        assert row["d"] == "12.50"
        assert row["dt"] == "2026-11-02" and row["dtm"] == "2026-11-02 10:11:12" and row["t"] == "10:11:12"
        assert row["b"] == "base64:/wA="
        assert row["s"] == "héllo" and row["n"] is None and row["flag"] == 1
        assert row["exact"] == "0.3"  # DECIMAL arithmetic stays exact instead of becoming 0.30000000000000004
    finally:
        client.post("/api/connections/disconnect", headers={"X-Session-Token": token})
