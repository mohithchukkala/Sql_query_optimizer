from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.query import SqlRequest


class IndexRequest(SqlRequest):
    database: str | None = Field(default=None, max_length=100)


class DecisionRequest(BaseModel):
    decision: Literal["APPROVED", "REJECTED", "PROPOSED"]


class IndexColumn(BaseModel):
    name: str
    direction: Literal["ASC", "DESC"] = "ASC"


class Reason(BaseModel):
    column: str
    role: str  # equality filter | range filter | join key | group by | order by


class Benefit(BaseModel):
    level: Literal["high", "medium", "low"]
    summary: str
    rows_before: int | None
    rows_after: int | None
    basis: str


class Evidence(BaseModel):
    table_rows: int | None
    distinct_values: dict[str, int]
    matched_rows: int | None
    matched_pct: float | None
    composite_distinct: int | None
    source: str


class Recommendation(BaseModel):
    id: int | None = None
    table: str
    alias: str
    kind: Literal["single", "composite"]
    rule_code: str
    index_name: str
    columns: list[IndexColumn]
    reasons: list[Reason]
    create_sql: str
    drop_sql: str
    explanation: str
    benefit: Benefit
    drawbacks: list[str]
    storage_bytes_estimate: int | None
    evidence: Evidence
    plan_note: str | None
    supersedes: list[str] = []
    status: Literal["PROPOSED", "APPROVED", "REJECTED", "APPLIED"] = "PROPOSED"


class SkippedCandidate(BaseModel):
    table: str
    columns: list[str]
    code: str
    reason: str


class RecommendationResult(BaseModel):
    query_id: int | None
    database: str
    recommendations: list[Recommendation]
    skipped: list[SkippedCandidate]
    notes: list[str]
    plan_used: bool
    stats_note: str
