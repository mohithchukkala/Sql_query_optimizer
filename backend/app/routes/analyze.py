from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError

from app.database.session_store import TargetSession
from app.routes.deps import require_session
from app.schemas.plan import AnalyzeRequest, PlanAnalysis, PlanRequest
from app.services import history_store
from app.services.plan_service import ConfirmationRequired, explain_analyze, explain_estimate
from app.services.query_executor import QueryFailed, QueryRejected

router = APIRouter(prefix="/analyze", tags=["analyze"])


def _bad_request(exc: Exception) -> HTTPException:
    if isinstance(exc, QueryRejected):
        return HTTPException(status_code=400, detail=" ".join(exc.problems))
    return HTTPException(status_code=400, detail=str(exc))


@router.post("/plan", response_model=PlanAnalysis)
def plan(req: PlanRequest, session: TargetSession = Depends(require_session)):
    """Plain EXPLAIN. Does not run the query."""
    try:
        result = explain_estimate(session, req.sql, req.database)
        history_store.record_quietly(
            session, result.database, req.sql, plan_summary=history_store.plan_summary_of(result))
        return result
    except (QueryRejected, QueryFailed, ValueError) as exc:
        raise _bad_request(exc)
    except DBAPIError:
        raise HTTPException(status_code=502, detail="The database connection failed while explaining the query.")


@router.post("/explain-analyze", response_model=PlanAnalysis)
def analyze(req: AnalyzeRequest, session: TargetSession = Depends(require_session)):
    """EXPLAIN ANALYZE. Runs the query; expensive queries need confirm=true."""
    try:
        result = explain_analyze(session, req.sql, req.database, confirm=req.confirm)
        actual = result.actual
        measured = actual is not None and actual.time_ms is not None
        history_store.record_quietly(
            session, result.database, req.sql, plan_summary=history_store.plan_summary_of(result),
            time_ms=actual.time_ms if measured else None, source="EXPLAIN_ANALYZE" if measured else None,
            rows=int(actual.rows_returned) if measured and actual.rows_returned is not None else None,
        )
        return result
    except ConfirmationRequired as exc:
        return JSONResponse(
            status_code=409,
            content={"detail": exc.gate.reason, "requires_confirmation": True, "gate": exc.gate.model_dump()},
        )
    except (QueryRejected, QueryFailed, ValueError) as exc:
        history_store.record_timeout(session, req.sql, req.database, exc)
        raise _bad_request(exc)
    except DBAPIError:
        raise HTTPException(status_code=502, detail="The database connection failed while analyzing the query.")
