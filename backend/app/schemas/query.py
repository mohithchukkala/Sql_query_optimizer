from pydantic import BaseModel, Field


class SqlRequest(BaseModel):
    sql: str = Field(max_length=20000)


class ExecuteRequest(SqlRequest):
    database: str | None = Field(default=None, max_length=100)


class SyntaxIssue(BaseModel):
    message: str
    line: int | None = None
    col: int | None = None


class TableRef(BaseModel):
    name: str
    database: str | None = None
    alias: str | None = None


class Condition(BaseModel):
    sql: str
    operator: str
    columns: list[str]
    functions_on_columns: list[str]


class Equality(BaseModel):
    left: str
    right: str


class JoinInfo(BaseModel):
    table: str
    kind: str
    condition: str | None
    equalities: list[Equality]
    scope: str  # "main" or "subquery"


class OrderItem(BaseModel):
    expression: str
    descending: bool


class SubqueryInfo(BaseModel):
    sql: str
    location: str
    correlated: bool


class ParsedQuery(BaseModel):
    statement_type: str
    set_operation: str | None
    normalized_sql: str
    tables: list[TableRef]
    ctes: list[str]
    columns: list[str]
    select_star: bool
    distinct: bool
    aggregates: list[str]
    where: list[Condition]
    where_has_or: bool
    joins: list[JoinInfo]
    group_by: list[str]
    having: str | None
    order_by: list[OrderItem]
    limit: int | None
    subqueries: list[SubqueryInfo]


class Validation(BaseModel):
    executable: bool
    problems: list[str]
    warnings: list[str]


class ParseResponse(BaseModel):
    ok: bool
    syntax_errors: list[SyntaxIssue]
    parsed: ParsedQuery | None
    validation: Validation


class Limits(BaseModel):
    max_rows: int
    timeout_seconds: int


class ExecuteResponse(BaseModel):
    columns: list[str]
    rows: list[list]
    row_count: int
    truncated: bool
    elapsed_ms: float
    elapsed_note: str
    database: str
    limits: Limits
