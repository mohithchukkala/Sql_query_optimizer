from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError

from app.database.session_store import TargetSession
from app.routes.deps import require_session
from app.schemas.optimization import Equivalence, OptimizationResult, OptimizeRequest, VerifyRequest
from app.services import optimization_service, optimization_store
from app.services.query_executor import QueryFailed, QueryRejected

router = APIRouter(prefix="/optimizations", tags=["optimizations"])


@router.post("/analyze", response_model=OptimizationResult)
def analyze(req: OptimizeRequest, session: TargetSession = Depends(require_session)):
    """Rewrite suggestions and warnings for a SELECT. Suggestions are validated with EXPLAIN only; none is executed."""
    try:
        return optimization_service.analyze_rewrites(session, req.sql, req.database)
    except QueryRejected as exc:
        raise HTTPException(status_code=400, detail=" ".join(exc.problems))
    except (QueryFailed, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except DBAPIError:
        raise HTTPException(status_code=502, detail="The database connection failed during the analysis.")


@router.post("/{optimization_id}/verify", response_model=Equivalence)
def verify(optimization_id: int, req: VerifyRequest, session: TargetSession = Depends(require_session)):
    """Run the original and the rewrite (read-only, limited) and compare results. Requires confirm=true."""
    try:
        return optimization_service.verify_rewrite(session, optimization_id, req.confirm)
    except optimization_store.UnknownSuggestion:
        raise HTTPException(status_code=404, detail="Rewrite suggestion not found.")
    except optimization_service.ConfirmationRequired as exc:
        return JSONResponse(status_code=409, content={"detail": str(exc), "requires_confirmation": True})
    except QueryRejected as exc:
        raise HTTPException(status_code=400, detail=" ".join(exc.problems))
    except (QueryFailed, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except DBAPIError:
        raise HTTPException(status_code=502, detail="The database connection failed during the check.")
