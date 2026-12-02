from pydantic import BaseModel, Field


class ConnectionRequest(BaseModel):
    host: str = Field(min_length=1, max_length=255)
    port: int = Field(default=3306, ge=1, le=65535)
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(default="", max_length=255)
    database: str | None = Field(default=None, max_length=100)


class ConnectionTestResult(BaseModel):
    ok: bool
    message: str
    server_version: str | None = None
    supports_explain_analyze: bool | None = None


class ConnectionInfo(BaseModel):
    """Everything about a live connection except the password."""
    session_token: str
    host: str
    port: int
    username: str
    database: str | None
    server_version: str
    supports_explain_analyze: bool
    connection_id: int | None = None


class ColumnInfo(BaseModel):
    name: str
    data_type: str
    nullable: bool
    key: str
    default: str | None
    extra: str
    collation: str | None = None


class IndexInfo(BaseModel):
    name: str
    columns: list[str]
    unique: bool
    index_type: str
    cardinality: int | None


class TableSummary(BaseModel):
    name: str
    engine: str | None
    estimated_rows: int | None
    data_bytes: int | None
    index_bytes: int | None


class TableDetail(BaseModel):
    database: str
    name: str
    estimated_rows: int | None
    columns: list[ColumnInfo]
    indexes: list[IndexInfo]
