from pydantic import BaseModel, Field

MAX_THRESHOLD_MS = 3_600_000  # one hour


class Cause(BaseModel):
    code: str
    title: str
    evidence: str  # what in the saved data supports it
    hint: str      # what usually helps; a suggestion, not a diagnosis


class SlowOptimization(BaseModel):
    optimization_id: int
    kind: str
    title: str
    status: str
    equivalence: str
    latest_verdict: str | None  # verdict of the latest benchmark, if the rewrite was benchmarked


class SlowQuery(BaseModel):
    query_id: int
    database_name: str
    query_text: str
    query_kind: str | None
    actual_time_ms: float
    actual_time_source: str | None
    lower_bound: bool           # True: stopped by the time limit, so the real time is at least this
    times_threshold: float
    executed_at: str | None
    analyzed_at: str
    est_rows: int | None
    used_index: bool | None
    full_scan: bool | None
    needs_plan: bool            # no plan facts were ever saved, so causes from the plan cannot be given
    causes: list[Cause]
    optimizations: list[SlowOptimization]


class SlowQueryList(BaseModel):
    threshold_ms: int
    items: list[SlowQuery]
    total: int
    limit: int
    offset: int
    notes: list[str]


class ThresholdUpdate(BaseModel):
    threshold_ms: int = Field(strict=True, ge=1, le=MAX_THRESHOLD_MS)  # strict: no true/false, no "5", no 1.0


class Threshold(BaseModel):
    threshold_ms: int
