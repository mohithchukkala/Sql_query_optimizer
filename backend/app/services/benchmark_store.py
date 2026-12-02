"""Persistence for benchmark results (performance_metrics) and the list of rewrites that can be benchmarked."""
import json

from sqlalchemy import text

from app.database.meta import get_meta_engine
from app.schemas.benchmark import BenchmarkCandidate, BenchmarkResult, BenchmarkSummary


class UnknownBenchmark(Exception):
    pass


def title_expr(alias: str) -> str:
    """SQL for a readable name of an optimization: the rewrite's title, or "Index <name> on <table>" for an index."""
    d = f"{alias}.details_json"
    return (f"CASE WHEN {alias}.kind = 'INDEX' AND JSON_EXTRACT({d}, '$.index_name') IS NOT NULL THEN CONCAT('Index ', JSON_UNQUOTE(JSON_EXTRACT({d}, '$.index_name')), "
            f"' on ', JSON_UNQUOTE(JSON_EXTRACT({d}, '$.table'))) ELSE JSON_UNQUOTE(JSON_EXTRACT({d}, '$.title')) END")


def _clamp_pct(v: float) -> float:
    return max(-99999.0, min(100.0, v))  # the column is DECIMAL(7,2)


def save_result(result: BenchmarkResult) -> int:
    o, p = result.original, result.optimized
    params = {
        "oid": result.optimization_id, "runs": result.runs,
        "oa": o.stats.mean_ms, "om": o.stats.median_ms, "os": o.stats.stdev_ms,
        "pa": p.stats.mean_ms, "pm": p.stats.median_ms, "ps": p.stats.stdev_ms,
        "oe": o.est_rows_examined, "pe": p.est_rows_examined,
        "oar": None if o.actual_rows_read is None else int(round(o.actual_rows_read)),
        "par": None if p.actual_rows_read is None else int(round(p.actual_rows_read)),
        "oi": bool(o.indexes_used), "pi": bool(p.indexes_used),
        "opj": json.dumps({"access": [a.model_dump() for a in o.access], "indexes_used": o.indexes_used}),
        "ppj": json.dumps({"access": [a.model_dump() for a in p.access], "indexes_used": p.indexes_used}),
        "imp": _clamp_pct(result.improvement_pct), "details": json.dumps(result.model_dump()),
    }
    with get_meta_engine().begin() as conn:
        res = conn.execute(
            text("INSERT INTO performance_metrics (optimization_id, runs, orig_avg_ms, orig_median_ms, orig_stdev_ms, "
                 "opt_avg_ms, opt_median_ms, opt_stdev_ms, orig_est_rows, opt_est_rows, orig_actual_rows, opt_actual_rows, "
                 "orig_used_index, opt_used_index, orig_plan_json, opt_plan_json, improvement_pct, details_json) "
                 "VALUES (:oid, :runs, :oa, :om, :os, :pa, :pm, :ps, :oe, :pe, :oar, :par, :oi, :pi, :opj, :ppj, :imp, :details)"),
            params,
        )
        bench_id = int(res.lastrowid)
        if result.query_id is not None:  # the query now has a real measured time and row count
            # A rewrite benchmark measures the original query. An index simulation measures the same query before and
            # after the index; the database now has the index, so the "after" side describes the query as it runs today.
            now = p if result.kind == "INDEX" else o
            conn.execute(
                text("UPDATE query_history SET actual_time_ms = :t, actual_rows = :r, used_index = :u, full_scan = :f, "
                     "actual_time_source = 'BENCHMARK', executed_at = CURRENT_TIMESTAMP WHERE query_id = :q"),
                {"t": now.stats.mean_ms, "r": now.rows_returned, "u": bool(now.indexes_used), "f": bool(now.full_table_scans), "q": result.query_id},
            )
    return bench_id


def _summary(row) -> BenchmarkSummary:
    return BenchmarkSummary(
        id=row["metric_id"], measured_at=str(row["measured_at"]), runs=row["runs"],
        original_mean_ms=float(row["orig_avg_ms"]), optimized_mean_ms=float(row["opt_avg_ms"]),
        improvement_pct=None if row["improvement_pct"] is None else float(row["improvement_pct"]),
        verdict=row["verdict"],
    )


SUMMARY_SQL = (
    "SELECT metric_id, measured_at, runs, orig_avg_ms, opt_avg_ms, improvement_pct, "
    "JSON_UNQUOTE(JSON_EXTRACT(details_json, '$.verdict')) AS verdict FROM performance_metrics "
)


def history(optimization_id: int, limit: int = 50) -> list[BenchmarkSummary]:
    with get_meta_engine().connect() as conn:
        rows = conn.execute(
            text(SUMMARY_SQL + "WHERE optimization_id = :id ORDER BY metric_id DESC LIMIT :n"),
            {"id": optimization_id, "n": limit},
        ).mappings().all()
    return [_summary(r) for r in rows]


def load_result(bench_id: int) -> BenchmarkResult:
    with get_meta_engine().connect() as conn:
        row = conn.execute(
            text("SELECT metric_id, details_json FROM performance_metrics WHERE metric_id = :id"), {"id": bench_id}
        ).mappings().first()
    if row is None or not row["details_json"]:
        raise UnknownBenchmark()
    result = BenchmarkResult.model_validate(json.loads(row["details_json"]))
    result.id = row["metric_id"]
    return result


def blocked_reason(status: str, equivalence: str) -> str | None:
    if equivalence == "MISMATCH":
        return "Its results differ from the original query, so its speed cannot be compared."
    if equivalence != "VERIFIED":
        return "Check its equivalence first (Recommendations page): a faster query that returns different rows is not an optimization."
    if status != "APPROVED":
        return "Approve it first (Recommendations page)."
    return None


def candidates(limit: int = 100) -> list[BenchmarkCandidate]:
    with get_meta_engine().connect() as conn:
        rows = conn.execute(
            text("SELECT o.optimization_id, o.rule_code, o.original_sql, o.suggested_sql, o.status, o.equivalence, "
                 "o.details_json, q.database_name FROM optimization_history o JOIN query_history q ON q.query_id = o.query_id "
                 "WHERE o.kind = 'REWRITE' AND o.suggested_sql IS NOT NULL ORDER BY o.optimization_id DESC LIMIT :n"),
            {"n": limit},
        ).mappings().all()
        counts = {
            r["optimization_id"]: r["n"] for r in conn.execute(
                text("SELECT optimization_id, COUNT(*) AS n FROM performance_metrics GROUP BY optimization_id")
            ).mappings()
        }
    out = []
    for r in rows:
        oid = r["optimization_id"]
        details = json.loads(r["details_json"]) if r["details_json"] else {}
        reason = blocked_reason(r["status"], r["equivalence"])
        last = history(oid, 1) if counts.get(oid) else []
        out.append(BenchmarkCandidate(
            optimization_id=oid, rule_code=r["rule_code"], title=details.get("title") or r["rule_code"],
            database=r["database_name"], original_sql=r["original_sql"], suggested_sql=r["suggested_sql"],
            status=r["status"], equivalence=r["equivalence"], eligible=reason is None, blocked_reason=reason,
            benchmark_count=counts.get(oid, 0), last_benchmark=last[0] if last else None,
        ))
    return out
