"""Measures the table statistics the recommender needs, with read-only COUNT queries.

One scan per table returns: the exact row count, the distinct count of every candidate column,
how many rows this query's own constant filters match, and the average length of string columns.
A second scan (only for composite keys) returns distinct counts of column combinations.

Every identifier is taken from information_schema metadata (never from raw user text), quoted, and
the statements run through readonly_connection: read-only transaction plus server-side timeout.
"""
from dataclasses import dataclass, field

from sqlalchemy.exc import DBAPIError

from app.database.config import settings
from app.database.session_store import TargetSession
from app.optimizers.index_candidates import Need
from app.services.query_executor import readonly_connection

STATS_MAX_ROWS = 3_000_000  # above this a measuring scan is not worth the cost; estimates are used instead


def q(identifier: str) -> str:
    return "`" + identifier.replace("`", "``") + "`"


@dataclass
class TableStats:
    rows: int | None = None
    distinct: dict[str, int] = field(default_factory=dict)
    matched_rows: int | None = None
    avg_length: dict[str, float] = field(default_factory=dict)
    source: str = "unavailable"
    note: str = ""

    @property
    def measured(self) -> bool:
        return self.rows is not None


def candidate_columns(need: Need) -> list[str]:
    cols: list[str] = []
    for c in [j.column for j in need.join] + need.eq + need.range + need.group + [c for c, _ in need.order]:
        if c not in cols:
            cols.append(c)
    return cols


def gather_table_stats(
    session: TargetSession, db: str, need: Need, estimated_rows: int | None, string_columns: set[str]
) -> TableStats:
    if estimated_rows is not None and estimated_rows > STATS_MAX_ROWS:
        return TableStats(note=f"{need.table} has about {estimated_rows:,} rows; measuring scans were skipped for size.")
    cols = candidate_columns(need)
    if not cols:
        return TableStats()
    parts = ["COUNT(*)"]
    parts += [f"COUNT(DISTINCT {q(c)})" for c in cols]
    pred = " AND ".join(f"({p})" for p in need.local_predicates)
    parts.append(f"SUM(CASE WHEN {pred} THEN 1 ELSE 0 END)" if pred else "NULL")
    str_cols = [c for c in cols if c in string_columns]
    parts += [f"AVG(CHAR_LENGTH({q(c)}))" for c in str_cols]
    sql = f"SELECT {', '.join(parts)} FROM {q(need.table)} AS {q(need.alias)}"
    try:
        with readonly_connection(session, db, settings.query_timeout_seconds) as raw:
            row = raw.exec_driver_sql(sql).fetchone()
    except DBAPIError as exc:
        code = (getattr(getattr(exc, "orig", None), "args", None) or [None])[0]
        return TableStats(note=f"Statistics for {need.table} could not be measured (MySQL error {code}).")
    n = int(row[0])
    distinct = {c: int(row[1 + i]) for i, c in enumerate(cols)}
    matched = row[1 + len(cols)]
    avg = {c: float(row[2 + len(cols) + i]) for i, c in enumerate(str_cols) if row[2 + len(cols) + i] is not None}
    return TableStats(
        rows=n, distinct=distinct, matched_rows=int(matched) if matched is not None else None,
        avg_length=avg, source="measured with a read-only COUNT scan",
    )


def gather_composite_distinct(
    session: TargetSession, db: str, table: str, keys: list[tuple[str, ...]]
) -> dict[tuple[str, ...], int]:
    """Distinct counts of column combinations. Returns {} if the scan fails or times out."""
    keys = [k for k in dict.fromkeys(keys) if len(k) >= 2]
    if not keys:
        return {}
    exprs = ", ".join(f"COUNT(DISTINCT {', '.join(q(c) for c in k)})" for k in keys)
    try:
        with readonly_connection(session, db, settings.query_timeout_seconds) as raw:
            row = raw.exec_driver_sql(f"SELECT {exprs} FROM {q(table)}").fetchone()
    except DBAPIError:
        return {}
    return {k: int(row[i]) for i, k in enumerate(keys)}
