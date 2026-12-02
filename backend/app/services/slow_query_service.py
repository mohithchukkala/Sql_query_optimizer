"""Slow query detection from the saved execution history.

A query is slow when its latest measured time is strictly above the threshold. A query stopped by the time limit has
only a lower bound ("at least N ms"); it is slow when that bound is above the threshold. A query that was never run
has no time and is never reported as slow. The Dashboard counts slow queries with the same rule and the same setting.
"""
import json

from sqlalchemy import bindparam, text

from app.database.meta import get_meta_engine
from app.optimizers.slow_causes import causes_for
from app.schemas.slow_queries import MAX_THRESHOLD_MS, SlowOptimization, SlowQuery, SlowQueryList
from app.services import benchmark_store
from app.services.history_service import MAX_LIMIT
from app.services.settings_service import get_int_setting, set_int_setting

DEFAULT_THRESHOLD_MS = 500
SORTS = {
    "actual_time_ms": "q.actual_time_ms",
    "executed_at": "q.executed_at",
    "analyzed_at": "q.analyzed_at",
    "database_name": "q.database_name",
}
NOTES = [
    "Only queries QueryLens has run or measured can be detected; a query that was only explained has no time.",
    "Times come from different measurements (a run in the editor, EXPLAIN ANALYZE, or a benchmark average), so they are not directly comparable. The source is shown with each time.",
    "A query marked 'at least' was stopped by the time limit. Its real time is longer and unknown.",
    "Causes are possibilities drawn from the saved plan and query text, not a diagnosis of the actual run.",
]


def get_threshold() -> int:
    return get_int_setting("slow_threshold_ms", DEFAULT_THRESHOLD_MS)


def set_threshold(ms: int) -> int:
    if isinstance(ms, bool) or not isinstance(ms, int) or not 1 <= ms <= MAX_THRESHOLD_MS:
        raise ValueError(f"The threshold must be a whole number of milliseconds between 1 and {MAX_THRESHOLD_MS:,}.")
    set_int_setting("slow_threshold_ms", ms)
    return ms


def _json(value):
    if value is None or isinstance(value, (dict, list)):
        return value
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return None


def _bool(v):
    return None if v is None else bool(v)


def list_slow(database: str | None = None, sort: str = "actual_time_ms", order: str = "desc", limit: int = 25, offset: int = 0) -> SlowQueryList:
    if sort not in SORTS:
        raise ValueError(f"Cannot sort by '{sort}'. Choose one of: {', '.join(SORTS)}.")
    if order not in ("asc", "desc"):
        raise ValueError("Order must be 'asc' or 'desc'.")
    limit = max(1, min(int(limit), MAX_LIMIT))
    offset = max(0, int(offset))
    threshold = get_threshold()

    clause = "WHERE q.actual_time_ms > :thr" + (" AND q.database_name = :db" if database else "")
    params = {"thr": threshold, **({"db": database} if database else {})}
    col = SORTS[sort]
    direction = "ASC" if order == "asc" else "DESC"
    nulls_last = "" if sort in ("analyzed_at", "database_name") else f"({col} IS NULL), "
    with get_meta_engine().connect() as conn:
        total = conn.execute(text("SELECT COUNT(*) FROM query_history q " + clause), params).scalar()
        rows = conn.execute(
            text("SELECT q.query_id, q.database_name, q.query_text, q.query_kind, q.actual_time_ms, q.actual_time_source, "
                 "q.executed_at, q.analyzed_at, q.est_rows, q.used_index, q.full_scan, q.parse_json FROM query_history q "
                 + clause + f" ORDER BY {nulls_last}{col} {direction}, q.query_id DESC LIMIT :limit OFFSET :offset"),
            {**params, "limit": limit, "offset": offset},
        ).mappings().all()
        opts: dict[int, list[SlowOptimization]] = {}
        if rows:
            found = conn.execute(
                text("SELECT o.query_id, o.optimization_id, o.kind, o.status, o.equivalence, o.rule_code, "
                     + benchmark_store.title_expr("o") + " AS title, "
                     "(SELECT JSON_UNQUOTE(JSON_EXTRACT(p.details_json, '$.verdict')) FROM performance_metrics p "
                     " WHERE p.optimization_id = o.optimization_id ORDER BY p.metric_id DESC LIMIT 1) AS verdict "
                     "FROM optimization_history o WHERE o.query_id IN :ids ORDER BY o.optimization_id DESC"
                     ).bindparams(bindparam("ids", expanding=True)),
                {"ids": [r["query_id"] for r in rows]},
            ).mappings().all()
            for o in found:
                opts.setdefault(o["query_id"], []).append(SlowOptimization(
                    optimization_id=o["optimization_id"], kind=o["kind"], title=o["title"] or o["rule_code"], status=o["status"],
                    equivalence=o["equivalence"], latest_verdict=o["verdict"],
                ))

    items = []
    for r in rows:
        ms = float(r["actual_time_ms"])
        full_scan, used_index, est_rows = _bool(r["full_scan"]), _bool(r["used_index"]), r["est_rows"]
        items.append(SlowQuery(
            query_id=r["query_id"], database_name=r["database_name"], query_text=r["query_text"], query_kind=r["query_kind"],
            actual_time_ms=ms, actual_time_source=r["actual_time_source"], lower_bound=r["actual_time_source"] == "TIMEOUT",
            times_threshold=round(ms / threshold, 1), executed_at=None if r["executed_at"] is None else str(r["executed_at"]),
            analyzed_at=str(r["analyzed_at"]), est_rows=est_rows, used_index=used_index, full_scan=full_scan,
            needs_plan=full_scan is None and used_index is None and est_rows is None,
            causes=causes_for(_json(r["parse_json"]), full_scan=full_scan, used_index=used_index, est_rows=est_rows,
                              time_ms=ms, time_source=r["actual_time_source"]),
            optimizations=opts.get(r["query_id"], []),
        ))
    return SlowQueryList(threshold_ms=threshold, items=items, total=int(total), limit=limit, offset=offset, notes=NOTES)
