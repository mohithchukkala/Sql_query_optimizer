from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import DBAPIError

from app.database.session_store import TargetSession
from app.routes.deps import require_session
from app.schemas.recommendation import DecisionRequest, IndexRequest, RecommendationResult
from app.services import recommendation_store
from app.services.query_executor import QueryFailed, QueryRejected
from app.services.recommendation_service import analyze_for_indexes

router = APIRouter(prefix="/recommendations", tags=["recommendations"])


@router.post("/indexes", response_model=RecommendationResult)
def index_recommendations(req: IndexRequest, session: TargetSession = Depends(require_session)):
    """Analyze a SELECT and recommend indexes. Reads only; it never creates an index."""
    try:
        return analyze_for_indexes(session, req.sql, req.database)
    except QueryRejected as exc:
        raise HTTPException(status_code=400, detail=" ".join(exc.problems))
    except (QueryFailed, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except DBAPIError:
        raise HTTPException(status_code=502, detail="The database connection failed during the analysis.")


@router.post("/{optimization_id}/decision")
def decide(optimization_id: int, req: DecisionRequest):
    """Record approve/reject/reset. Does not change the target database."""
    try:
        status = recommendation_store.set_decision(optimization_id, req.decision)
    except recommendation_store.UnknownRecommendation:
        raise HTTPException(status_code=404, detail="Recommendation not found.")
    except recommendation_store.DecisionNotAllowed as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    return {"id": optimization_id, "status": status}
