"""Reads the saved query history: search, filters, sorting, paging and the detail of one analysis."""
import json

from sqlalchemy import text

from app.database.meta import get_meta_engine
from app.schemas.history import HistoryDetail, HistoryFilters, HistoryItem, HistoryList, HistoryOptimization
from app.services import benchmark_store
from app.services.history_store import KINDS
from app.services.settings_service import get_int_setting

MAX_LIMIT = 100
ESC = "!"
SORTS = {
    "analyzed_at": "q.analyzed_at",
    "actual_time_ms": "q.actual_time_ms",
    "est_cost": "q.est_cost",
    "est_rows": "q.est_rows",
    "database_name": "q.database_name",
    "optimization_count": "optimization_count",
}

SELECT = (
    "SELECT q.query_id, q.database_name, q.query_text, q.query_kind, q.analyzed_at, q.est_cost, q.est_rows, q.actual_time_ms, "
    "q.actual_time_source, q.executed_at, q.actual_rows, q.used_index, q.full_scan, "
    "(SELECT COUNT(*) FROM optimization_history o WHERE o.query_id = q.query_id) AS optimization_count, "
    "(SELECT COUNT(*) FROM optimization_history o JOIN performance_metrics p ON p.optimization_id = o.optimization_id "
    " WHERE o.query_id = q.query_id) AS benchmark_count FROM query_history q "
)


class UnknownQuery(Exception):
    pass


def _like(term: str) -> str:
    """A LIKE pattern that matches the term literally (so a typed % or _ is not a wildcard)."""
    escaped = term.replace(ESC, ESC + ESC).replace("%", ESC + "%").replace("_", ESC + "_")
    return f"%{escaped}%"


def _bool(v):
    return None if v is None else bool(v)


def _item(r) -> HistoryItem:
    return HistoryItem(
        query_id=r["query_id"], database_name=r["database_name"], query_text=r["query_text"], query_kind=r["query_kind"],
        analyzed_at=str(r["analyzed_at"]), est_cost=None if r["est_cost"] is None else float(r["est_cost"]),
        est_rows=r["est_rows"], actual_time_ms=None if r["actual_time_ms"] is None else float(r["actual_time_ms"]),
        actual_time_source=r["actual_time_source"], executed_at=None if r["executed_at"] is None else str(r["executed_at"]),
        actual_rows=r["actual_rows"], used_index=_bool(r["used_index"]), full_scan=_bool(r["full_scan"]),
        optimization_count=int(r["optimization_count"]), benchmark_count=int(r["benchmark_count"]),
    )


def list_history(
    search: str | None = None, kind: str | None = None, database: str | None = None,
    min_ms: float | None = None, max_ms: float | None = None, measured: str | None = None,
    sort: str = "analyzed_at", order: str = "desc", limit: int = 25, offset: int = 0,
) -> HistoryList:
    if sort not in SORTS:
        raise ValueError(f"Cannot sort by '{sort}'. Choose one of: {', '.join(SORTS)}.")
    if order not in ("asc", "desc"):
        raise ValueError("Order must be 'asc' or 'desc'.")
    if kind is not None and kind not in KINDS:
        raise ValueError(f"Unknown query type '{kind}'. Choose one of: {', '.join(KINDS)}.")
    if measured not in (None, "yes", "no"):
        raise ValueError("measured must be 'yes' or 'no'.")
    if min_ms is not None and max_ms is not None and min_ms > max_ms:
        raise ValueError("The minimum execution time is larger than the maximum.")
    limit = max(1, min(int(limit), MAX_LIMIT))
    offset = max(0, int(offset))

    where, params = [], {}
    if search and search.strip():
        params["s"] = _like(search.strip())
        where.append(f"(q.query_text LIKE :s ESCAPE '{ESC}' OR q.database_name LIKE :s ESCAPE '{ESC}')")
    if kind:
        where.append("q.query_kind = :kind")
        params["kind"] = kind
    if database:
        where.append("q.database_name = :db")
        params["db"] = database
    if min_ms is not None:
        where.append("q.actual_time_ms >= :min_ms")
        params["min_ms"] = min_ms
    if max_ms is not None:
        # a query stopped by the time limit took AT LEAST its recorded time, so it can never be shown to be under a maximum
        where.append("(q.actual_time_ms <= :max_ms AND COALESCE(q.actual_time_source, '') <> 'TIMEOUT')")
        params["max_ms"] = max_ms
    if measured == "yes":
        where.append("q.actual_time_ms IS NOT NULL")
    elif measured == "no":
        where.append("q.actual_time_ms IS NULL")
    clause = ("WHERE " + " AND ".join(where) + " ") if where else ""

    col = SORTS[sort]
    direction = "ASC" if order == "asc" else "DESC"
    # rows with no value for the sort column (never measured, no estimate) always come last
    nulls_last = "" if sort in ("analyzed_at", "database_name", "optimization_count") else f"({col} IS NULL), "
    with get_meta_engine().connect() as conn:
        total = conn.execute(text("SELECT COUNT(*) FROM query_history q " + clause), params).scalar()
        rows = conn.execute(
            text(SELECT + clause + f"ORDER BY {nulls_last}{col} {direction}, q.query_id DESC LIMIT :limit OFFSET :offset"),
            {**params, "limit": limit, "offset": offset},
        ).mappings().all()
    return HistoryList(items=[_item(r) for r in rows], total=int(total), limit=limit, offset=offset)


def filters() -> HistoryFilters:
    with get_meta_engine().connect() as conn:
        dbs = [r[0] for r in conn.execute(text("SELECT DISTINCT database_name FROM query_history ORDER BY database_name"))]
    return HistoryFilters(databases=dbs, kinds=list(KINDS), slow_threshold_ms=get_int_setting("slow_threshold_ms", 500))


def detail(query_id: int) -> HistoryDetail:
    with get_meta_engine().connect() as conn:
        row = conn.execute(text(SELECT + "WHERE q.query_id = :id"), {"id": query_id}).mappings().first()
        if row is None:
            raise UnknownQuery(f"There is no saved query with id {query_id}.")
        extra = conn.execute(text("SELECT parse_json, tables_json FROM query_history WHERE query_id = :id"), {"id": query_id}).mappings().first()
        opts = conn.execute(
            text("SELECT optimization_id, kind, rule_code, explanation, status, equivalence, suggested_sql, created_at, "
                 + benchmark_store.title_expr("o") + " AS title FROM optimization_history o "
                 "WHERE o.query_id = :id ORDER BY o.optimization_id DESC"),
            {"id": query_id},
        ).mappings().all()
    parsed = _json(extra["parse_json"])
    tables = _json(extra["tables_json"]) or []
    optimizations = [
        HistoryOptimization(
            optimization_id=o["optimization_id"], kind=o["kind"], rule_code=o["rule_code"], title=o["title"] or o["rule_code"],
            explanation=o["explanation"], status=o["status"], equivalence=o["equivalence"], suggested_sql=o["suggested_sql"],
            created_at=str(o["created_at"]), benchmarks=benchmark_store.history(o["optimization_id"], limit=10),
        )
        for o in opts
    ]
    return HistoryDetail(item=_item(row), parsed=parsed if isinstance(parsed, dict) else None, tables=list(tables), optimizations=optimizations)


def _json(value):
    if value is None or isinstance(value, (dict, list)):
        return value
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return None
