from pydantic import BaseModel, Field

from app.schemas.query import SqlRequest


class PlanRequest(SqlRequest):
    database: str | None = Field(default=None, max_length=100)


class AnalyzeRequest(PlanRequest):
    confirm: bool = False


class TableAccess(BaseModel):
    """One table access step from EXPLAIN FORMAT=JSON (optimizer estimates, in join order)."""
    position: int
    table: str
    access_type: str | None
    possible_keys: list[str]
    key: str | None
    used_key_parts: list[str]
    key_length: str | None
    ref: list[str]
    est_rows_examined_per_scan: int | None
    est_rows_produced: int | None
    est_filtered_pct: float | None
    est_loops: int | None
    read_cost: float | None
    prefix_cost: float | None
    attached_condition: str | None
    covering_index: bool
    index_condition_pushdown: bool
    join_buffer: str | None
    derived: bool
    in_dependent_subquery: bool


class PlanNode(BaseModel):
    """One node of the EXPLAIN tree. est_* are optimizer estimates; actual_* exist only after EXPLAIN ANALYZE."""
    id: int
    parent: int | None
    depth: int
    operation: str
    kind: str
    table: str | None
    index: str | None
    est_cost: float | None
    est_rows: float | None
    actual_first_row_ms: float | None
    actual_ms: float | None
    actual_rows: float | None
    loops: int | None
    never_executed: bool
    flags: list[str]


class Finding(BaseModel):
    code: str
    severity: str  # high | medium | low | ok
    title: str
    detail: str
    table: str | None = None


class ExplainStep(BaseModel):
    step: int
    text: str


class EstimatedMetrics(BaseModel):
    query_cost: float | None
    query_cost_note: str
    rows_examined: int | None
    rows_examined_note: str


class ActualMetrics(BaseModel):
    time_ms: float | None
    time_note: str
    rows_returned: float | None
    rows_read_from_tables: float | None
    rows_note: str
    explain_analyze_wall_ms: float


class Gate(BaseModel):
    estimated_rows_examined: int | None
    threshold_rows: int
    needs_confirmation: bool
    analyze_available: bool
    reason: str


class PlanSummary(BaseModel):
    uses_index: bool
    indexes_used: list[str]
    full_table_scans: list[str]
    full_index_scans: list[str]
    uses_filesort: bool
    uses_temporary_table: bool
    uses_join_buffer: bool
    join_count: int


class PlanAnalysis(BaseModel):
    mode: str  # "estimate" (plain EXPLAIN, query not run) or "analyze" (EXPLAIN ANALYZE, query was run)
    database: str
    server_version: str
    tables: list[TableAccess]
    tree: list[PlanNode]
    tree_text: str
    plan_json: dict
    estimated: EstimatedMetrics
    actual: ActualMetrics | None
    summary: PlanSummary
    findings: list[Finding]
    explanation: list[ExplainStep]
    notes: list[str]
    gate: Gate
