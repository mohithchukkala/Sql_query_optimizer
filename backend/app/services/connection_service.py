import re

from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL, Engine
from sqlalchemy.exc import DBAPIError

from app.database.config import settings
from app.database.meta import get_meta_engine
from app.database.session_store import TargetSession
from app.schemas.connection import ConnectionRequest

MIN_EXPLAIN_ANALYZE = (8, 0, 18)


class ConnectionFailure(Exception):
    """A connection problem with a message that is safe to show the user."""


def friendly_error(exc: Exception, req: ConnectionRequest) -> str:
    """Translate driver errors into messages that never echo the password."""
    code = None
    orig = getattr(exc, "orig", None)
    if orig is not None and getattr(orig, "args", None):
        first = orig.args[0]
        code = first if isinstance(first, int) else None
    if code == 1045:
        return "Access denied: the username or password is incorrect."
    if code in (2002, 2003, 2005, 2013):
        return f"Cannot reach MySQL at {req.host}:{req.port}. Check that the server is running and the host/port are correct."
    if code == 1049:
        return f"Unknown database '{req.database}'."
    if code == 1044:
        return f"User '{req.username}' has no access to database '{req.database}'."
    return f"Connection failed ({type(exc).__name__}{f' {code}' if code else ''})."


def parse_version(version: str) -> tuple[int, int, int]:
    m = re.match(r"(\d+)\.(\d+)\.(\d+)", version)
    return (int(m[1]), int(m[2]), int(m[3])) if m else (0, 0, 0)


def build_engine(req: ConnectionRequest) -> Engine:
    url = URL.create(
        "mysql+pymysql",
        username=req.username,
        password=req.password,
        host=req.host,
        port=req.port,
        database=req.database or None,
    )
    return create_engine(
        url,
        pool_size=3,
        max_overflow=2,
        pool_pre_ping=True,
        pool_recycle=1800,
        connect_args={"connect_timeout": 5, "read_timeout": settings.query_timeout_seconds + 5},
    )


def open_session(req: ConnectionRequest) -> TargetSession:
    """Connect, verify, and return a session. Raises ConnectionFailure on any problem."""
    engine = build_engine(req)
    try:
        with engine.connect() as conn:
            version = conn.execute(text("SELECT VERSION()")).scalar() or ""
    except DBAPIError as exc:
        engine.dispose()
        raise ConnectionFailure(friendly_error(exc, req)) from None
    except Exception as exc:
        engine.dispose()
        raise ConnectionFailure(friendly_error(exc, req)) from None
    return TargetSession(
        engine=engine,
        host=req.host,
        port=req.port,
        username=req.username,
        database=req.database or None,
        server_version=version,
        supports_explain_analyze=parse_version(version) >= MIN_EXPLAIN_ANALYZE,
    )


def remember_connection(session: TargetSession) -> int | None:
    """Store non-sensitive connection details in the metadata DB. Never stores the password."""
    label = f"{session.username}@{session.host}:{session.port}/{session.database or ''}"
    params = {
        "label": label,
        "host": session.host,
        "port": session.port,
        "user": session.username,
        "db": session.database or "",
    }
    try:
        with get_meta_engine().begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO database_connections (label, host, port, username, database_name) "
                    "VALUES (:label, :host, :port, :user, :db) "
                    "ON DUPLICATE KEY UPDATE last_used_at = CURRENT_TIMESTAMP"
                ),
                params,
            )
            return conn.execute(
                text(
                    "SELECT connection_id FROM database_connections "
                    "WHERE host=:host AND port=:port AND username=:user AND database_name=:db"
                ),
                params,
            ).scalar()
    except Exception:
        return None  # history is optional; never block connecting because the meta DB is down
