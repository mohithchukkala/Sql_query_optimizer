from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.optimization import PlanAccess

MIN_RUNS = 3
MAX_RUNS = 20


class BenchmarkRequest(BaseModel):
    optimization_id: int
    runs: int | None = Field(default=None, ge=MIN_RUNS, le=MAX_RUNS)
    confirm: bool = False


class RunStats(BaseModel):
    """Wall-clock milliseconds of measured runs (execute + fetch every row). Warm-up runs are listed but not counted."""
    runs_ms: list[float]
    warmup_ms: list[float]
    mean_ms: float
    median_ms: float
    min_ms: float
    max_ms: float
    stdev_ms: float
    cv_pct: float  # stdev as a percentage of the mean: how noisy the measurement was


class SideResult(BaseModel):
    label: Literal["original", "optimized"]
    sql: str
    stats: RunStats
    rows_returned: int
    est_rows_examined: int | None
    actual_rows_read: float | None
    explain_analyze_ms: float | None
    indexes_used: list[str]
    full_table_scans: list[str]
    full_index_scans: list[str]
    uses_filesort: bool
    uses_temporary_table: bool
    access: list[PlanAccess]


class BenchmarkResult(BaseModel):
    id: int | None = None
    optimization_id: int
    query_id: int | None = None
    database: str
    measured_at: str
    runs: int
    warmup_runs: int
    original: SideResult
    optimized: SideResult
    delta_ms: float
    improvement_pct: float            # (original mean - optimized mean) / original mean * 100; negative = slower
    median_improvement_pct: float
    speedup: float | None             # original mean / optimized mean
    verdict: Literal["faster", "slower", "no_clear_difference", "insufficient_data"]
    significant: bool
    rows_match: bool
    stopped_early: bool
    explanation: str
    caveats: list[str]
    # Added in Phase 12. Older stored results lack these and load with the defaults (a rewrite benchmark).
    # For kind "INDEX", "original" is the query BEFORE the index and "optimized" the same query AFTER it.
    kind: Literal["REWRITE", "INDEX"] = "REWRITE"
    index_name: str | None = None
    index_table: str | None = None
    index_columns: list[str] = []
    create_sql: str | None = None
    results_identical: bool | None = None   # None: not compared in full (too many rows, or a check could not run)
    results_note: str | None = None


class BenchmarkSummary(BaseModel):
    id: int
    measured_at: str
    runs: int
    original_mean_ms: float
    optimized_mean_ms: float
    improvement_pct: float | None
    verdict: str | None


class BenchmarkCandidate(BaseModel):
    optimization_id: int
    rule_code: str
    title: str
    database: str
    original_sql: str
    suggested_sql: str
    status: str
    equivalence: str
    eligible: bool
    blocked_reason: str | None
    benchmark_count: int
    last_benchmark: BenchmarkSummary | None
