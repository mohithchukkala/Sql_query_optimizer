from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.query import SqlRequest


class OptimizeRequest(SqlRequest):
    database: str | None = Field(default=None, max_length=100)


class VerifyRequest(BaseModel):
    confirm: bool = False


class Change(BaseModel):
    before: str
    after: str


class PlanAccess(BaseModel):
    table: str
    access_type: str | None
    key: str | None


class PlanDigest(BaseModel):
    """A few facts from EXPLAIN. Everything here is an optimizer estimate; nothing was executed."""
    est_cost: float | None
    est_rows_examined: int | None
    full_table_scans: list[str]
    full_index_scans: list[str] = []
    indexes_used: list[str]
    uses_filesort: bool
    uses_temporary_table: bool
    access: list[PlanAccess]


class PlanComparison(BaseModel):
    original: PlanDigest
    suggested: PlanDigest
    verdict: Literal["lower_estimate", "same_estimate", "higher_estimate", "unknown"]
    note: str


class RewriteValidation(BaseModel):
    syntax_ok: bool
    read_only_select: bool
    mysql_accepts: bool
    problems: list[str] = []


class Equivalence(BaseModel):
    status: Literal["NOT_CHECKED", "VERIFIED", "MISMATCH", "INCONCLUSIVE"] = "NOT_CHECKED"
    detail: str | None = None


class Suggestion(BaseModel):
    id: int | None = None
    kind: Literal["rewrite", "advice"]
    rule_code: str
    severity: Literal["high", "medium", "low"]
    title: str
    explanation: str
    original_sql: str
    suggested_sql: str | None = None
    changes: list[Change] = []
    assumptions: list[str] = []
    validation: RewriteValidation | None = None
    plan_comparison: PlanComparison | None = None
    equivalence: Equivalence = Equivalence()
    status: Literal["PROPOSED", "APPROVED", "REJECTED", "APPLIED"] = "PROPOSED"


class DiscardedRewrite(BaseModel):
    rule_code: str
    reason: str


class OptimizationResult(BaseModel):
    query_id: int | None
    database: str
    original_sql: str
    suggestions: list[Suggestion]
    discarded: list[DiscardedRewrite]
    notes: list[str]
