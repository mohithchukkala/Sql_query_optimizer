"""The only code in QueryLens that changes the structure of a user's database: CREATE INDEX and DROP INDEX.

Why this is narrow on purpose
  * The browser never sends SQL. The statements are built here from a stored recommendation (table, index name, columns).
  * Only two exact statement shapes exist. `assert_allowed` re-checks every statement against a strict pattern right
    before it runs, so a bug elsewhere cannot turn this into a general "run any DDL" door.
  * Every identifier must be plain (letters, digits, `_`, `$`, at most 64 characters) and must exist in
    information_schema (table and columns) before anything is built.
  * ALGORITHM=INPLACE LOCK=NONE makes MySQL refuse the statement instead of silently locking the table for writes.
  * DDL runs on its own short-lived connection (the normal one is a READ ONLY transaction that cannot run DDL), with a
    short metadata-lock wait, and the connection is disposed afterwards. The password is never read or stored here:
    the engine URL object is reused as it is.
  * It needs only MySQL's INDEX privilege. QueryLens never changes grants.
"""
import re
from contextlib import contextmanager
from dataclasses import dataclass, field

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import DBAPIError
from sqlalchemy.pool import NullPool

from app.database.session_store import TargetSession
from app.services.query_executor import QueryFailed

MAX_TABLE_ROWS = 5_000_000   # estimated rows; above this QueryLens will not build an index for you
LOCK_WAIT_SECONDS = 10       # how long CREATE/DROP waits for other sessions that hold the table (metadata lock)
DDL_READ_TIMEOUT = 600       # seconds the driver waits for the server while an index is built
MAX_COLUMNS = 16

_IDENT = r"[A-Za-z0-9_$]{1,64}"
_COL = rf"`{_IDENT}`(?: DESC)?"
CREATE_RE = re.compile(rf"^CREATE INDEX `({_IDENT})` ON `({_IDENT})` \(({_COL}(?:, {_COL})*)\) ALGORITHM=INPLACE LOCK=NONE$")
DROP_RE = re.compile(rf"^DROP INDEX `({_IDENT})` ON `({_IDENT})` ALGORITHM=INPLACE LOCK=NONE$")
_IDENT_RE = re.compile(rf"^{_IDENT}$")


class DDLRefused(Exception):
    """A statement or identifier was refused before anything was sent to the database."""


@dataclass(frozen=True)
class IndexSpec:
    table: str
    index_name: str
    columns: tuple[tuple[str, str], ...]  # (column, "ASC" | "DESC")

    @property
    def column_names(self) -> list[str]:
        return [c for c, _ in self.columns]


@dataclass
class Conflict:
    code: str
    message: str


@dataclass
class LiveState:
    """What the database looks like right now for the table an index would go on."""
    table_exists: bool = False
    engine: str | None = None
    est_rows: int | None = None
    columns: set[str] = field(default_factory=set)
    indexes: dict[str, list[str]] = field(default_factory=dict)  # name -> ordered column names
    conflicts: list[Conflict] = field(default_factory=list)


def _q(identifier: str) -> str:
    if not _IDENT_RE.match(identifier):
        raise DDLRefused(f"'{identifier[:40]}' is not a plain identifier (letters, digits, _ and $, up to 64 characters).")
    return "`" + identifier + "`"


def spec_from_details(details: dict) -> IndexSpec:
    """Build the spec from a stored index recommendation and check it agrees with the CREATE INDEX text that was shown."""
    try:
        table, name = details["table"], details["index_name"]
        cols = tuple((c["name"], "DESC" if c.get("direction") == "DESC" else "ASC") for c in details["columns"])
    except (KeyError, TypeError):
        raise DDLRefused("The stored recommendation is incomplete, so no index can be built from it.") from None
    if not cols or len(cols) > MAX_COLUMNS:
        raise DDLRefused(f"An index needs between 1 and {MAX_COLUMNS} columns.")
    if len({c.lower() for c, _ in cols}) != len(cols):
        raise DDLRefused("The same column appears twice in the index.")
    spec = IndexSpec(table, name, cols)
    for ident in (table, name, *spec.column_names):
        _q(ident)
    shown = details.get("create_sql")
    if shown != _shown_form(spec):
        raise DDLRefused("The stored CREATE INDEX text does not match the recommendation's table, name and columns, so it was not run.")
    return spec


def _shown_form(spec: IndexSpec) -> str:
    """The statement as the recommender displays it (no ALGORITHM/LOCK clause)."""
    cols = ", ".join(_q(c) + (" DESC" if d == "DESC" else "") for c, d in spec.columns)
    return f"CREATE INDEX {_q(spec.index_name)} ON {_q(spec.table)} ({cols})"


def build_create(spec: IndexSpec) -> str:
    return _shown_form(spec) + " ALGORITHM=INPLACE LOCK=NONE"


def build_drop(spec: IndexSpec) -> str:
    return f"DROP INDEX {_q(spec.index_name)} ON {_q(spec.table)} ALGORITHM=INPLACE LOCK=NONE"


def assert_allowed(sql: str) -> str:
    """Last gate before execution: the statement must be exactly CREATE INDEX or DROP INDEX in our own shape."""
    if not isinstance(sql, str) or "\n" in sql or ";" in sql:
        raise DDLRefused("Only a single CREATE INDEX or DROP INDEX statement is allowed.")
    m = CREATE_RE.match(sql) or DROP_RE.match(sql)
    if not m:
        raise DDLRefused("Only a single CREATE INDEX or DROP INDEX statement is allowed.")
    if m.group(1).upper() == "PRIMARY":
        raise DDLRefused("The PRIMARY key is never changed.")
    return sql


# ---------------------------------------------------------------------------- live state

def read_state(session: TargetSession, db: str, spec: IndexSpec) -> LiveState:
    """Look up the table, its columns and indexes in information_schema (plain reads, no locks held)."""
    state = LiveState()
    with session.engine.connect() as conn:
        t = conn.execute(
            text("SELECT ENGINE AS engine, TABLE_ROWS AS est_rows FROM information_schema.TABLES "
                 "WHERE TABLE_SCHEMA = :db AND TABLE_NAME = :t AND TABLE_TYPE = 'BASE TABLE'"),
            {"db": db, "t": spec.table},
        ).mappings().first()
        if t is None:
            return state
        state.table_exists = True
        state.engine = t["engine"]
        state.est_rows = int(t["est_rows"]) if t["est_rows"] is not None else None
        state.columns = {
            r.lower() for r in conn.execute(
                text("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :db AND TABLE_NAME = :t"),
                {"db": db, "t": spec.table},
            ).scalars()
        }
        for r in conn.execute(
            text("SELECT INDEX_NAME AS name, COLUMN_NAME AS col FROM information_schema.STATISTICS "
                 "WHERE TABLE_SCHEMA = :db AND TABLE_NAME = :t ORDER BY INDEX_NAME, SEQ_IN_INDEX"),
            {"db": db, "t": spec.table},
        ).mappings():
            state.indexes.setdefault(r["name"], []).append(r["col"])
    return state


def _leading(existing: list[str], wanted: list[str]) -> bool:
    return [c.lower() for c in existing[: len(wanted)]] == [c.lower() for c in wanted]


def conflicts_for_create(state: LiveState, spec: IndexSpec) -> list[Conflict]:
    out: list[Conflict] = []
    if not state.table_exists:
        return [Conflict("no_table", f"Table '{spec.table}' does not exist in this database.")]
    missing = [c for c in spec.column_names if c.lower() not in state.columns]
    if missing:
        out.append(Conflict("no_column", f"Column(s) {', '.join(missing)} no longer exist on '{spec.table}'."))
    if (state.engine or "").upper() != "INNODB":
        out.append(Conflict("engine", f"The table uses the {state.engine} engine; QueryLens only builds indexes online on InnoDB tables."))
    if state.est_rows is not None and state.est_rows > MAX_TABLE_ROWS:
        out.append(Conflict("too_large", f"The table has about {state.est_rows:,} rows, above the {MAX_TABLE_ROWS:,}-row limit for building an index from QueryLens."))
    if any(n.lower() == spec.index_name.lower() for n in state.indexes):
        out.append(Conflict("name_exists", f"An index named '{spec.index_name}' already exists on '{spec.table}'."))
    for name, cols in state.indexes.items():
        if name.lower() != spec.index_name.lower() and _leading(cols, spec.column_names):
            out.append(Conflict("equivalent", f"Index '{name}' already starts with ({', '.join(spec.column_names)}), so a new index would add little."))
            break
    return out


def index_matches(state: LiveState, spec: IndexSpec) -> bool:
    """True when the live index with this name has exactly the columns we would have created."""
    for name, cols in state.indexes.items():
        if name.lower() == spec.index_name.lower():
            return [c.lower() for c in cols] == [c.lower() for c in spec.column_names]
    return False


def index_exists(state: LiveState, spec: IndexSpec) -> bool:
    return any(n.lower() == spec.index_name.lower() for n in state.indexes)


# ---------------------------------------------------------------------------- running DDL

def _ddl_engine(session: TargetSession) -> Engine:
    # Same URL object (credentials stay inside it), but a pool-less engine with a long read timeout just for this statement.
    return create_engine(
        session.engine.url, poolclass=NullPool, isolation_level="AUTOCOMMIT",
        connect_args={"connect_timeout": 5, "read_timeout": DDL_READ_TIMEOUT},
    )


def translate_ddl_error(exc: DBAPIError, db: str, what: str) -> QueryFailed:
    orig = getattr(exc, "orig", None)
    args = getattr(orig, "args", ()) or ()
    code = args[0] if args and isinstance(args[0], int) else None
    msg = args[1] if len(args) > 1 else str(orig or exc)
    if code in (1142, 1044, 1227):
        return QueryFailed(
            f"Permission denied: the connected MySQL user is not allowed to {what} in '{db}' (it needs the INDEX privilege). "
            "QueryLens never changes database permissions; ask your database administrator.", code)
    if code in (1205, 3572):
        return QueryFailed(
            f"Another session is using the table and did not release it within {LOCK_WAIT_SECONDS}s, so MySQL gave up waiting. Try again when the table is quiet.", code)
    if code == 1061:
        return QueryFailed("An index with that name already exists.", code)
    if code == 1091:
        return QueryFailed("That index does not exist.", code)
    if code in (1846, 1845, 4092):
        return QueryFailed(f"MySQL cannot do this online (ALGORITHM=INPLACE, LOCK=NONE), so it refused rather than lock the table: {msg}", code)
    if code in (2006, 2013):
        return QueryFailed("The connection to MySQL was lost while the statement ran, so its outcome is unknown until the database is checked.", code)
    return QueryFailed(f"MySQL error {code}: {msg}" if code else f"MySQL error: {msg}", code)


@contextmanager
def ddl_connection(session: TargetSession, db: str):
    engine = _ddl_engine(session)
    conn = engine.connect()
    try:
        conn.exec_driver_sql("USE " + _q(db))
        conn.exec_driver_sql(f"SET SESSION lock_wait_timeout = {int(LOCK_WAIT_SECONDS)}")
        yield conn
    finally:
        try:
            conn.close()
        finally:
            engine.dispose()


def run_ddl(session: TargetSession, db: str, sql: str, what: str) -> None:
    """Run one allowed statement. Raises DDLRefused before connecting, or QueryFailed with a safe message."""
    assert_allowed(sql)
    try:
        with ddl_connection(session, db) as conn:
            conn.exec_driver_sql(sql)
    except DBAPIError as exc:
        raise translate_ddl_error(exc, db, what) from None
