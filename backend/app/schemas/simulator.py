from pydantic import BaseModel, Field

from app.schemas.benchmark import MAX_RUNS, MIN_RUNS, BenchmarkSummary


class SimulateRequest(BaseModel):
    optimization_id: int
    runs: int | None = Field(default=None, ge=MIN_RUNS, le=MAX_RUNS)
    confirm: bool = False


class DropRequest(BaseModel):
    optimization_id: int
    confirm: bool = False


class IndexCandidate(BaseModel):
    optimization_id: int
    index_name: str
    table: str
    columns: list[str]
    database: str
    query_text: str
    status: str                         # APPROVED (not built) or APPLIED (QueryLens built it)
    benefit_level: str | None
    simulation_count: int
    last_simulation: BenchmarkSummary | None


class ExistingIndex(BaseModel):
    name: str
    columns: list[str]


class Conflict(BaseModel):
    code: str
    message: str


class SimulationLimits(BaseModel):
    max_table_rows: int
    lock_wait_seconds: int
    query_timeout_seconds: int
    max_compare_rows: int
    default_runs: int


class SimulationPreview(BaseModel):
    """What pressing Run would do, read live from the database. Nothing is changed by asking for it."""
    optimization_id: int
    database: str
    table: str
    index_name: str
    columns: list[str]
    query_text: str
    status: str
    create_statement: str               # the exact statement QueryLens would run
    drop_statement: str                 # the exact statement the Drop button would run
    table_exists: bool
    engine: str | None
    table_rows_estimate: int | None
    existing_indexes: list[ExistingIndex]
    index_exists_now: bool
    created_by_querylens: bool          # APPLIED, and the live index has exactly the recommended columns
    conflicts: list[Conflict]
    can_simulate: bool
    can_drop: bool
    blocked_reason: str | None
    limits: SimulationLimits


class DropResult(BaseModel):
    optimization_id: int
    status: str
    dropped: bool
    message: str
