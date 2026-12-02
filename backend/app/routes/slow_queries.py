from fastapi import APIRouter, HTTPException, Query

from app.schemas.slow_queries import SlowQueryList, Threshold, ThresholdUpdate
from app.services import slow_query_service

router = APIRouter(tags=["slow-queries"])


@router.get("/slow-queries", response_model=SlowQueryList)
def list_slow(
    database: str | None = Query(default=None, max_length=100),
    sort: str = Query(default="actual_time_ms", max_length=30),
    order: str = Query(default="desc", max_length=4),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
):
    """Saved queries above the slow-query threshold. Reads only the QueryLens metadata, so it needs no database connection."""
    try:
        return slow_query_service.list_slow(database or None, sort, order, limit, offset)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.put("/slow-queries/threshold", response_model=Threshold)
def set_threshold(body: ThresholdUpdate):
    """Saves the threshold in QueryLens's own settings. Nothing in your database is touched."""
    return Threshold(threshold_ms=slow_query_service.set_threshold(body.threshold_ms))
