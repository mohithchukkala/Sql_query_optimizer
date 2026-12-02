from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import DBAPIError

from app.database.session_store import TargetSession
from app.routes.deps import require_session
from app.schemas.connection import TableDetail, TableSummary
from app.services import schema_service

router = APIRouter(prefix="/schema", tags=["schema"])


def _db(session: TargetSession, database: str | None) -> str:
    try:
        return schema_service.resolve_database(session, database)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/databases", response_model=list[str])
def databases(session: TargetSession = Depends(require_session)):
    try:
        return schema_service.list_databases(session)
    except DBAPIError:
        raise HTTPException(status_code=502, detail="Could not list databases.")


@router.get("/tables", response_model=list[TableSummary])
def tables(database: str | None = None, session: TargetSession = Depends(require_session)):
    db = _db(session, database)
    try:
        return schema_service.list_tables(session, db)
    except DBAPIError:
        raise HTTPException(status_code=502, detail="Could not list tables.")


@router.get("/tables/{table}", response_model=TableDetail)
def table(table: str, database: str | None = None, session: TargetSession = Depends(require_session)):
    db = _db(session, database)
    try:
        detail = schema_service.table_detail(session, db, table)
    except DBAPIError:
        raise HTTPException(status_code=502, detail="Could not read table structure.")
    if detail is None:
        raise HTTPException(status_code=404, detail=f"Table '{table}' not found in '{db}'.")
    return detail
