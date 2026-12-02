from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError

from app.database.session_store import TargetSession
from app.routes.deps import require_session
from app.schemas.benchmark import BenchmarkResult
from app.schemas.simulator import DropRequest, DropResult, IndexCandidate, SimulateRequest, SimulationPreview
from app.services import index_ddl, recommendation_store, simulator_service as sim
from app.services.query_executor import QueryFailed, QueryRejected

router = APIRouter(prefix="/simulator", tags=["index simulator"])

BUSY = "Another index simulation or drop is running. Wait for it to finish, then try again."


def _conflict(exc: Exception):
    """The gates that stop a request before (or without) changing anything map to 409 with a machine-readable reason."""
    if isinstance(exc, sim.SimulationNotAllowed):
        return JSONResponse(status_code=409, content={"detail": str(exc), "reason": exc.reason})
    if isinstance(exc, sim.ConfirmationRequired):
        return JSONResponse(status_code=409, content={"detail": str(exc), "requires_confirmation": True, "reason": "confirm"})
    return JSONResponse(status_code=409, content={"detail": BUSY, "reason": "busy"})


def _guard(call):
    try:
        return call()
    except recommendation_store.UnknownRecommendation:
        raise HTTPException(status_code=404, detail="Index recommendation not found.")
    except (sim.SimulationNotAllowed, sim.ConfirmationRequired, sim.SimulationBusy) as exc:
        return _conflict(exc)
    except sim.SimulationFailed as exc:
        # Something went wrong around CREATE INDEX: say plainly whether the index exists now.
        return JSONResponse(status_code=502, content={
            "detail": str(exc), "reason": "failed", "index_created": exc.index_created, "status": exc.status})
    except QueryRejected as exc:
        raise HTTPException(status_code=400, detail=" ".join(exc.problems))
    except (QueryFailed, ValueError, index_ddl.DDLRefused) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except DBAPIError:
        raise HTTPException(status_code=502, detail="The database connection failed. Check the table's indexes before trying again.")


@router.get("/candidates", response_model=list[IndexCandidate])
def candidates():
    """Approved index recommendations, and the ones QueryLens already created, with their latest simulation."""
    return sim.candidates()


@router.get("/preview", response_model=SimulationPreview)
def preview(optimization_id: int, session: TargetSession = Depends(require_session)):
    """The exact statement, the live table state and any blocker. Reads information_schema only; changes nothing."""
    return _guard(lambda: sim.preview(session, optimization_id))


@router.post("/run", response_model=BenchmarkResult)
def run(req: SimulateRequest, session: TargetSession = Depends(require_session)):
    """Measure the query, CREATE the approved index, measure again. Needs an approved recommendation and confirm=true."""
    return _guard(lambda: sim.run_simulation(session, req.optimization_id, req.confirm, req.runs))


@router.post("/drop", response_model=DropResult)
def drop(req: DropRequest, session: TargetSession = Depends(require_session)):
    """Drop an index QueryLens created. Needs confirm=true."""
    return _guard(lambda: sim.drop_index(session, req.optimization_id, req.confirm))
