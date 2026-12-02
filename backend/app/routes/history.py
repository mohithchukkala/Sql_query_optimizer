from fastapi import APIRouter, HTTPException, Query

from app.schemas.history import Dashboard, HistoryDetail, HistoryFilters, HistoryList
from app.services import dashboard_service, history_service

router = APIRouter(tags=["history"])


@router.get("/history", response_model=HistoryList)
def list_history(
    search: str | None = Query(default=None, max_length=200),
    kind: str | None = Query(default=None, max_length=20),
    database: str | None = Query(default=None, max_length=100),
    min_ms: float | None = Query(default=None, ge=0),
    max_ms: float | None = Query(default=None, ge=0),
    measured: str | None = Query(default=None, max_length=3),
    sort: str = Query(default="analyzed_at", max_length=30),
    order: str = Query(default="desc", max_length=4),
    limit: int = Query(default=25, ge=1, le=history_service.MAX_LIMIT),
    offset: int = Query(default=0, ge=0),
):
    """Saved queries. Reads only the QueryLens metadata, so it works without a database connection."""
    try:
        return history_service.list_history(search, kind, database, min_ms, max_ms, measured, sort, order, limit, offset)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/history/filters", response_model=HistoryFilters)
def filters():
    return history_service.filters()


@router.get("/history/{query_id}", response_model=HistoryDetail)
def detail(query_id: int):
    try:
        return history_service.detail(query_id)
    except history_service.UnknownQuery as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/dashboard", response_model=Dashboard)
def dashboard(database: str | None = Query(default=None, max_length=100)):
    return dashboard_service.build(database or None)
