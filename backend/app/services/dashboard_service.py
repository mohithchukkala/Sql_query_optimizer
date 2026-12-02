"""Dashboard numbers. Every figure is computed from what is stored in querylens_meta; nothing is hardcoded or estimated.

Definitions (also returned to the page as notes):
  * Average / slow-query figures use only queries that have a measured time. A query that was never run is not "fast".
  * A benchmarked optimization counts as successful only when its LATEST benchmark verdict is "faster", i.e. the
    difference was clearly bigger than the run-to-run noise. "Slower", "no clear difference" and "not enough data"
    results are counted separately and never as successes.
"""
from sqlalchemy import text

from app.database.meta import get_meta_engine
from app.schemas.history import (
    Comparison, Dashboard, DashboardTotals, IndexUsage, RecentAnalysis,
)
from app.services import benchmark_store
from app.services.settings_service import get_int_setting

VERDICTS = ("faster", "slower", "no_clear_difference", "insufficient_data")
KINDS = ("INDEX", "REWRITE")
STATUSES = ("PROPOSED", "APPROVED", "REJECTED", "APPLIED")
RECENT_LIMIT = 10
# A query stopped by the time limit has only a lower bound for its time, so it is left out of averages and maxima.
REAL_TIME = "CASE WHEN q.actual_time_source = 'TIMEOUT' THEN NULL ELSE q.actual_time_ms END"
COMPARISON_LIMIT = 8

NOTES = [
    "Averages include only queries with a measured time (run in the editor, EXPLAIN ANALYZE or benchmarked). Queries stopped by the time limit have only a lower bound, so they are left out of the average and the slowest time.",
    "A slow query is one whose measured time, or lower bound for a query stopped by the time limit, is above the slow-query threshold.",
    "A successful optimization is a rewrite benchmark or an index simulation whose latest result was clearly faster. Slower or inconclusive results are never counted as successes. For an index, \"original\" is the query before the index and \"optimized\" the same query after it.",
    "Index usage comes from the most recent plan saved for each query. Estimates are the optimizer's guess, not measurements.",
]


def _f(v):
    return None if v is None else float(v)


def _b(v):
    return None if v is None else bool(v)


def build(database: str | None = None) -> Dashboard:
    threshold = get_int_setting("slow_threshold_ms", 500)
    scope = " WHERE q.database_name = :db" if database else ""
    and_scope = " AND q.database_name = :db" if database else ""
    p = {"db": database} if database else {}
    with get_meta_engine().connect() as conn:
        t = conn.execute(
            text("SELECT COUNT(*) AS total, COUNT(" + REAL_TIME + ") AS measured, AVG(" + REAL_TIME + ") AS avg_ms, "
                 "MAX(" + REAL_TIME + ") AS max_ms, COALESCE(SUM(q.actual_time_source = 'TIMEOUT'), 0) AS timed_out, "
                 "COALESCE(SUM(q.actual_time_ms > :thr), 0) AS slow, "
                 "COALESCE(SUM(q.full_scan = 1), 0) AS fs, "
                 "COALESCE(SUM(q.full_scan IS NOT NULL AND q.full_scan = 0 AND q.used_index = 1), 0) AS idx, "
                 "COALESCE(SUM(q.full_scan = 0 AND q.used_index = 0), 0) AS neither, "
                 "COALESCE(SUM(q.full_scan IS NULL OR (q.full_scan = 0 AND q.used_index IS NULL)), 0) AS unknown "
                 "FROM query_history q" + scope),
            {**p, "thr": threshold},
        ).mappings().first()

        by = conn.execute(
            text("SELECT o.kind, o.status, COUNT(*) AS n FROM optimization_history o JOIN query_history q ON q.query_id = o.query_id"
                 + scope + " GROUP BY o.kind, o.status"), p,
        ).mappings().all()

        bench = conn.execute(
            text("SELECT p.optimization_id, p.runs, p.orig_avg_ms, p.opt_avg_ms, p.improvement_pct, p.measured_at, "
                 "JSON_UNQUOTE(JSON_EXTRACT(p.details_json, '$.verdict')) AS verdict, "
                 + benchmark_store.title_expr("o") + " AS title, o.kind, o.rule_code, q.database_name "
                 "FROM performance_metrics p JOIN optimization_history o ON o.optimization_id = p.optimization_id "
                 "JOIN query_history q ON q.query_id = o.query_id "
                 "WHERE p.metric_id = (SELECT MAX(p2.metric_id) FROM performance_metrics p2 WHERE p2.optimization_id = p.optimization_id)"
                 + and_scope + " ORDER BY p.measured_at DESC, p.metric_id DESC"), p,
        ).mappings().all()

        recent = conn.execute(
            text("SELECT q.query_id, q.database_name, q.query_text, q.analyzed_at, q.actual_time_ms, q.actual_time_source, "
                 "q.used_index, q.full_scan FROM query_history q" + scope + " ORDER BY q.analyzed_at DESC, q.query_id DESC LIMIT :n"),
            {**p, "n": RECENT_LIMIT},
        ).mappings().all()

    by_kind = {k: 0 for k in KINDS}
    by_status = {s: 0 for s in STATUSES}
    index_by_status = {s: 0 for s in STATUSES}
    for r in by:
        by_kind[r["kind"]] = by_kind.get(r["kind"], 0) + int(r["n"])
        by_status[r["status"]] = by_status.get(r["status"], 0) + int(r["n"])
        if r["kind"] == "INDEX":
            index_by_status[r["status"]] = index_by_status.get(r["status"], 0) + int(r["n"])

    verdicts = {v: 0 for v in VERDICTS}
    for b in bench:
        if b["verdict"] in verdicts:
            verdicts[b["verdict"]] += 1

    totals = DashboardTotals(
        queries_analyzed=int(t["total"]), queries_with_time=int(t["measured"]), timed_out_queries=int(t["timed_out"]),
        average_ms=_f(t["avg_ms"]), max_ms=_f(t["max_ms"]),
        slow_threshold_ms=threshold, slow_queries=int(t["slow"]), recommendations=sum(by_kind.values()),
        recommendations_by_kind=by_kind, recommendations_by_status=by_status, optimizations_benchmarked=len(bench),
        verdicts=verdicts, successful_optimizations=verdicts["faster"],
    )
    comparisons = [
        Comparison(
            optimization_id=b["optimization_id"], kind=b["kind"], label=b["title"] or b["rule_code"], database_name=b["database_name"],
            measured_at=str(b["measured_at"]), runs=b["runs"], original_mean_ms=float(b["orig_avg_ms"]),
            optimized_mean_ms=float(b["opt_avg_ms"]), improvement_pct=_f(b["improvement_pct"]), verdict=b["verdict"],
        )
        for b in bench[:COMPARISON_LIMIT]
    ]
    return Dashboard(
        database=database, totals=totals,
        recent=[RecentAnalysis(
            query_id=r["query_id"], database_name=r["database_name"], query_text=r["query_text"], analyzed_at=str(r["analyzed_at"]),
            actual_time_ms=_f(r["actual_time_ms"]), actual_time_source=r["actual_time_source"],
            used_index=_b(r["used_index"]), full_scan=_b(r["full_scan"]),
        ) for r in recent],
        comparisons=comparisons,
        index_usage=IndexUsage(
            full_table_scan=int(t["fs"]), uses_index=int(t["idx"]), neither=int(t["neither"]), unknown=int(t["unknown"]),
            index_recommendations_by_status=index_by_status,
        ),
        notes=NOTES,
    )
