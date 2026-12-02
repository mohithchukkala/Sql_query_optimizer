from fastapi import APIRouter, Depends, Header, HTTPException

from app.database.session_store import TargetSession, add_session, get_session, remove_session
from app.routes.deps import require_session
from app.schemas.connection import ConnectionInfo, ConnectionRequest, ConnectionTestResult
from app.services.connection_service import ConnectionFailure, open_session, remember_connection

router = APIRouter(prefix="/connections", tags=["connections"])


def _info(token: str, s: TargetSession) -> ConnectionInfo:
    return ConnectionInfo(
        session_token=token,
        host=s.host,
        port=s.port,
        username=s.username,
        database=s.database,
        server_version=s.server_version,
        supports_explain_analyze=s.supports_explain_analyze,
        connection_id=s.connection_id,
    )


@router.post("/test", response_model=ConnectionTestResult)
def test_connection(req: ConnectionRequest):
    """Try the credentials and discard the connection."""
    try:
        session = open_session(req)
    except ConnectionFailure as exc:
        return ConnectionTestResult(ok=False, message=str(exc))
    session.engine.dispose()
    note = "" if session.supports_explain_analyze else " (EXPLAIN ANALYZE needs MySQL 8.0.18+; it will be disabled)"
    return ConnectionTestResult(
        ok=True,
        message=f"Connection successful. MySQL {session.server_version}{note}",
        server_version=session.server_version,
        supports_explain_analyze=session.supports_explain_analyze,
    )


@router.post("/connect", response_model=ConnectionInfo)
def connect(req: ConnectionRequest):
    try:
        session = open_session(req)
    except ConnectionFailure as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    session.connection_id = remember_connection(session)
    token = add_session(session)
    return _info(token, session)


@router.get("/current", response_model=ConnectionInfo)
def current(x_session_token: str | None = Header(default=None), session: TargetSession = Depends(require_session)):
    return _info(x_session_token or "", session)


@router.post("/disconnect")
def disconnect(x_session_token: str | None = Header(default=None)):
    return {"disconnected": remove_session(x_session_token)}
