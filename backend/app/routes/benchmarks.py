from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError

from app.database.session_store import TargetSession
from app.routes.deps import require_session
from app.schemas.benchmark import BenchmarkCandidate, BenchmarkRequest, BenchmarkResult, BenchmarkSummary
from app.services import benchmark_service, benchmark_store, optimization_store
from app.services.query_executor import QueryFailed, QueryRejected

router = APIRouter(prefix="/benchmarks", tags=["benchmarks"])


@router.get("/candidates", response_model=list[BenchmarkCandidate])
def candidates():
    """Saved rewrites, with whether each can be benchmarked yet (approved and equivalence verified)."""
    return benchmark_store.candidates()


@router.get("", response_model=list[BenchmarkSummary])
def history(optimization_id: int):
    return benchmark_store.history(optimization_id)


@router.post("/run", response_model=BenchmarkResult)
def run(req: BenchmarkRequest, session: TargetSession = Depends(require_session)):
    """Run the benchmark. Needs an approved, verified rewrite and confirm=true."""
    try:
        return benchmark_service.run_benchmark(session, req.optimization_id, req.confirm, req.runs)
    except optimization_store.UnknownSuggestion:
        raise HTTPException(status_code=404, detail="Rewrite suggestion not found.")
    except benchmark_service.BenchmarkNotAllowed as exc:
        return JSONResponse(status_code=409, content={"detail": str(exc), "reason": exc.reason})
    except benchmark_service.ConfirmationRequired as exc:
        return JSONResponse(status_code=409, content={"detail": str(exc), "requires_confirmation": True, "reason": "confirm"})
    except QueryRejected as exc:
        raise HTTPException(status_code=400, detail=" ".join(exc.problems))
    except (QueryFailed, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except DBAPIError:
        raise HTTPException(status_code=502, detail="The database connection failed during the benchmark.")


@router.get("/{benchmark_id}", response_model=BenchmarkResult)
def get_one(benchmark_id: int):
    try:
        return benchmark_store.load_result(benchmark_id)
    except benchmark_store.UnknownBenchmark:
        raise HTTPException(status_code=404, detail="Benchmark not found.")
