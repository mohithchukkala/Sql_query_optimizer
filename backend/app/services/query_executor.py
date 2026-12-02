"""Safe execution of validated SELECT statements against the target database.

Safeguards, in the order they are applied:
  1. Validation on the syntax tree (single read-only SELECT only).
  2. The database name must be one the connected user can see (no identifier injection).
  3. START TRANSACTION READ ONLY, so MySQL itself rejects any write.
  4. max_execution_time (server-side timeout, milliseconds, SELECT only).
  5. sql_select_limit = max_rows + 1: the server stops producing rows at the cap.
"""
import base64
import time
from contextlib import contextmanager
from datetime import date, datetime, time as dtime, timedelta
from decimal import Decimal

from sqlalchemy.exc import DBAPIError

from app.analyzers.validator import validate_sql
from app.database.config import settings
from app.database.session_store import TargetSession
from app.schemas.query import ExecuteResponse, Limits
from app.services import schema_service

ELAPSED_NOTE = "Wall-clock time measured by QueryLens, including network and fetching rows. Not the optimizer's estimated cost."


class QueryRejected(Exception):
    def __init__(self, problems: list[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


class QueryFailed(Exception):
    """MySQL rejected or aborted the query. The message is safe to show (it never contains credentials)."""

    def __init__(self, message: str, code: int | None = None, timeout_s: int | None = None):
        super().__init__(message)
        self.code = code
        self.timeout_s = timeout_s  # set only when the query was stopped by the time limit


def _json_value(v):
    if v is None or isinstance(v, (int, float, str, bool)):
        return v
    if isinstance(v, Decimal):
        return str(v)
    if isinstance(v, (datetime, date, dtime)):
        return v.isoformat(sep=" ") if isinstance(v, datetime) else v.isoformat()
    if isinstance(v, timedelta):
        return str(v)
    if isinstance(v, (bytes, bytearray)):
        try:
            return bytes(v).decode("utf-8")
        except UnicodeDecodeError:
            return "base64:" + base64.b64encode(bytes(v)).decode()
    return str(v)


def translate_db_error(exc: DBAPIError, timeout_s: int) -> QueryFailed:
    orig = getattr(exc, "orig", None)
    args = getattr(orig, "args", ()) or ()
    code = args[0] if args and isinstance(args[0], int) else None
    msg = args[1] if len(args) > 1 else str(orig or exc)
    if code in (3024, 1317):
        return QueryFailed(f"Query stopped: it ran longer than the {timeout_s}s limit.", code, timeout_s=timeout_s)
    if code == 1142 or code == 1143:
        return QueryFailed(f"Permission denied: {msg}", code)
    return QueryFailed(f"MySQL error {code}: {msg}" if code else f"MySQL error: {msg}", code)


def check_database(session: TargetSession, database: str | None) -> str:
    db = schema_service.resolve_database(session, database)
    if db not in schema_service.list_databases(session):
        raise ValueError(f"Database '{db}' is not available to this user.")
    return db


@contextmanager
def readonly_connection(session: TargetSession, db: str, timeout_s: int, row_cap: int | None = None):
    """Yield a connection locked down for running user SELECTs.

    Applies: USE <db>, a server-side timeout, an optional server-side row cap (sql_select_limit),
    and a READ ONLY transaction. Everything is reset before the connection returns to the pool.
    The statement text goes to the driver untouched, so literal % signs (LIKE '%x') are safe.
    """
    quoted_db = "`" + db.replace("`", "``") + "`"
    conn = session.engine.connect()
    try:
        raw = conn.execution_options(no_parameters=True)
        raw.exec_driver_sql(f"USE {quoted_db}")
        raw.exec_driver_sql(f"SET SESSION max_execution_time = {int(timeout_s) * 1000}")
        if row_cap:
            raw.exec_driver_sql(f"SET SESSION sql_select_limit = {int(row_cap) + 1}")
        raw.exec_driver_sql("START TRANSACTION READ ONLY")
        yield raw
    finally:
        try:
            conn.rollback()
            conn.exec_driver_sql("SET SESSION sql_select_limit = DEFAULT")
            conn.exec_driver_sql("SET SESSION max_execution_time = DEFAULT")
            conn.rollback()
        except Exception:
            conn.invalidate()  # never return a connection with unknown limits to the pool
        conn.close()


def execute_select(
    session: TargetSession,
    sql: str,
    database: str | None,
    max_rows: int | None = None,
    timeout_s: int | None = None,
) -> ExecuteResponse:
    max_rows = max_rows or settings.max_result_rows
    timeout_s = timeout_s or settings.query_timeout_seconds

    outcome, validation = validate_sql(sql)
    if not validation.executable:
        raise QueryRejected(validation.problems)
    db = check_database(session, database)

    with readonly_connection(session, db, timeout_s, row_cap=max_rows) as raw:
        start = time.perf_counter()
        try:
            result = raw.exec_driver_sql(sql)
            columns = list(result.keys())
            fetched = result.fetchmany(max_rows + 1)
        except DBAPIError as exc:
            raise translate_db_error(exc, timeout_s) from None
        elapsed_ms = (time.perf_counter() - start) * 1000
    truncated = len(fetched) > max_rows
    rows = [[_json_value(v) for v in r] for r in fetched[:max_rows]]
    return ExecuteResponse(
        columns=columns,
        rows=rows,
        row_count=len(rows),
        truncated=truncated,
        elapsed_ms=round(elapsed_ms, 3),
        elapsed_note=ELAPSED_NOTE,
        database=db,
        limits=Limits(max_rows=max_rows, timeout_seconds=timeout_s),
    )
