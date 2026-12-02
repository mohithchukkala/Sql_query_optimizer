from fastapi import Header, HTTPException

from app.database.session_store import TargetSession, get_session


def require_session(x_session_token: str | None = Header(default=None)) -> TargetSession:
    session = get_session(x_session_token)
    if session is None:
        raise HTTPException(status_code=401, detail="Not connected. Connect to a database first.")
    return session
