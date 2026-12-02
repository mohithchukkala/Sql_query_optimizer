"""In-memory store of live target-database connections.

The password is used once to build a SQLAlchemy engine and is never kept: the engine holds the
only copy, inside the server process. Clients receive an opaque token and nothing else.
"""
import secrets
import threading
from dataclasses import dataclass

from sqlalchemy.engine import Engine


@dataclass
class TargetSession:
    engine: Engine
    host: str
    port: int
    username: str
    database: str | None
    server_version: str
    supports_explain_analyze: bool
    connection_id: int | None = None


_lock = threading.Lock()
_sessions: dict[str, TargetSession] = {}


def add_session(session: TargetSession) -> str:
    token = secrets.token_urlsafe(32)
    with _lock:
        _sessions[token] = session
    return token


def get_session(token: str | None) -> TargetSession | None:
    if not token:
        return None
    with _lock:
        return _sessions.get(token)


def remove_session(token: str | None) -> bool:
    with _lock:
        session = _sessions.pop(token, None) if token else None
    if session:
        session.engine.dispose()
        return True
    return False
