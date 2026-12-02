from pydantic import BaseModel

from app.schemas.benchmark import BenchmarkSummary


class HistoryItem(BaseModel):
    query_id: int
    database_name: str
    query_text: str
    query_kind: str | None
    analyzed_at: str
    est_cost: float | None
    est_rows: int | None
    actual_time_ms: float | None
    actual_time_source: str | None
    executed_at: str | None
    actual_rows: int | None
    used_index: bool | None
    full_scan: bool | None
    optimization_count: int
    benchmark_count: int


class HistoryList(BaseModel):
    items: list[HistoryItem]
    total: int
    limit: int
    offset: int


class HistoryFilters(BaseModel):
    databases: list[str]
    kinds: list[str]
    slow_threshold_ms: int


class HistoryOptimization(BaseModel):
    optimization_id: int
    kind: str
    rule_code: str
    title: str
    explanation: str
    status: str
    equivalence: str
    suggested_sql: str | None
    created_at: str
    benchmarks: list[BenchmarkSummary]


class HistoryDetail(BaseModel):
    item: HistoryItem
    parsed: dict | None
    tables: list[str]
    optimizations: list[HistoryOptimization]


class DashboardTotals(BaseModel):
    queries_analyzed: int
    queries_with_time: int
    timed_out_queries: int
    average_ms: float | None
    max_ms: float | None
    slow_threshold_ms: int
    slow_queries: int
    recommendations: int
    recommendations_by_kind: dict[str, int]
    recommendations_by_status: dict[str, int]
    optimizations_benchmarked: int
    verdicts: dict[str, int]
    successful_optimizations: int


class RecentAnalysis(BaseModel):
    query_id: int
    database_name: str
    query_text: str
    analyzed_at: str
    actual_time_ms: float | None
    actual_time_source: str | None
    used_index: bool | None
    full_scan: bool | None


class Comparison(BaseModel):
    optimization_id: int
    kind: str = "REWRITE"          # INDEX: "original" is the query before the index, "optimized" the same query after it
    label: str
    database_name: str
    measured_at: str
    runs: int
    original_mean_ms: float
    optimized_mean_ms: float
    improvement_pct: float | None
    verdict: str | None


class IndexUsage(BaseModel):
    full_table_scan: int
    uses_index: int
    neither: int
    unknown: int
    index_recommendations_by_status: dict[str, int]


class Dashboard(BaseModel):
    database: str | None
    totals: DashboardTotals
    recent: list[RecentAnalysis]
    comparisons: list[Comparison]
    index_usage: IndexUsage
    notes: list[str]
