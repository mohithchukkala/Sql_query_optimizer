from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import DBAPIError

from app.analyzers.sql_parser import extract
from app.analyzers.validator import validate_sql
from app.database.config import settings
from app.database.session_store import TargetSession
from app.routes.deps import require_session
from app.schemas.query import ExecuteRequest, ExecuteResponse, Limits, ParseResponse, SqlRequest
from app.services import history_store
from app.services.query_executor import QueryFailed, QueryRejected, execute_select

router = APIRouter(prefix="/query", tags=["query"])


@router.get("/limits", response_model=Limits)
def limits():
    return Limits(max_rows=settings.max_result_rows, timeout_seconds=settings.query_timeout_seconds)


@router.post("/parse", response_model=ParseResponse)
def parse(req: SqlRequest):
    """Parse and validate only. Needs no database connection and never runs the SQL."""
    outcome, validation = validate_sql(req.sql)
    parsed = extract(outcome.statements[0]) if outcome.statements else None
    return ParseResponse(ok=not outcome.errors, syntax_errors=outcome.errors, parsed=parsed, validation=validation)


@router.post("/execute", response_model=ExecuteResponse)
def execute(req: ExecuteRequest, session: TargetSession = Depends(require_session)):
    try:
        result = execute_select(session, req.sql, req.database)
        history_store.record_quietly(
            session, result.database, req.sql, time_ms=result.elapsed_ms, source="RUN",
            rows=None if result.truncated else result.row_count,  # a capped fetch is not the real row count
        )
        return result
    except QueryRejected as exc:
        raise HTTPException(status_code=400, detail=" ".join(exc.problems))
    except QueryFailed as exc:
        history_store.record_timeout(session, req.sql, req.database, exc)
        raise HTTPException(status_code=400, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except DBAPIError:
        raise HTTPException(status_code=502, detail="The database connection failed while running the query.")
