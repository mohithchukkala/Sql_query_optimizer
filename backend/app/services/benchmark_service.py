"""Benchmarks an approved, equivalence-verified rewrite against the original query with real executions.

Method
  * Warm-up: each query runs WARMUP_RUNS times first; those times are kept for display but never counted,
    so the measured runs see a warm MySQL buffer pool (MySQL 8 has no query cache).
  * Measured runs: N rounds, interleaved A,B / B,A / A,B ... so neither query always follows the other.
  * Each run executes the statement and streams every row (counting them). No row cap is applied, because a cap
    would let a query stop early and make it look faster than it is.
  * Every run uses the same read-only transaction and server-side time limit as normal execution.
  * A total time budget stops a benchmark of slow queries; fewer than MIN_ROUNDS complete rounds means no verdict.
  * Actual rows read come from one separate EXPLAIN ANALYZE per query, which is not part of the timings.
"""
import datetime
import time
from dataclasses import dataclass, field
from typing import Callable

from sqlalchemy.exc import DBAPIError

from app.analyzers.validator import validate_sql
from app.database.config import settings
from app.database.session_store import TargetSession
from app.schemas.benchmark import MAX_RUNS, MIN_RUNS, BenchmarkResult, SideResult
from app.schemas.optimization import PlanAccess
from app.schemas.plan import PlanAnalysis
from app.services import benchmark_stats as stats
from app.services import benchmark_store, optimization_store, plan_service
from app.services.query_executor import QueryFailed, QueryRejected, check_database, readonly_connection, translate_db_error
from app.services.settings_service import get_int_setting

WARMUP_RUNS = 1
BENCH_BUDGET_SECONDS = 60.0
FETCH_CHUNK = 5000


class ConfirmationRequired(Exception):
    pass


class BenchmarkNotAllowed(Exception):
    def __init__(self, reason: str, message: str):
        super().__init__(message)
        self.reason = reason


@dataclass
class Rounds:
    warmup_original: list[float] = field(default_factory=list)
    warmup_optimized: list[float] = field(default_factory=list)
    original_ms: list[float] = field(default_factory=list)
    optimized_ms: list[float] = field(default_factory=list)
    rows_original: int = 0
    rows_optimized: int = 0
    stopped_early: bool = False
    order: list[str] = field(default_factory=list)  # which query ran when (kept so the interleaving can be tested)


def run_rounds(
    execute: Callable[[str], tuple[float, int]], original_sql: str, optimized_sql: str, runs: int, warmup: int,
    budget_s: float, clock: Callable[[], float] = time.monotonic,
) -> Rounds:
    """Warm-up, then `runs` interleaved rounds. `execute(sql)` returns (milliseconds, rows) for one run."""
    out = Rounds()
    started = clock()

    def one(label: str, sql: str, measured: bool):
        ms, rows = execute(sql)
        out.order.append(f"{'' if measured else 'warmup-'}{label}")
        if label == "original":
            (out.original_ms if measured else out.warmup_original).append(ms)
            out.rows_original = rows
        else:
            (out.optimized_ms if measured else out.warmup_optimized).append(ms)
            out.rows_optimized = rows

    for _ in range(warmup):
        one("original", original_sql, False)
        one("optimized", optimized_sql, False)
    for i in range(runs):
        if clock() - started > budget_s:
            out.stopped_early = True
            break
        pair = [("original", original_sql), ("optimized", optimized_sql)]
        if i % 2 == 1:
            pair.reverse()
        for label, sql in pair:
            one(label, sql, True)
    return out


@dataclass
class Series:
    warmup_ms: list[float] = field(default_factory=list)
    runs_ms: list[float] = field(default_factory=list)
    rows: int = 0
    stopped_early: bool = False


def run_series(
    execute: Callable[[str], tuple[float, int]], sql: str, runs: int, warmup: int, budget_s: float,
    clock: Callable[[], float] = time.monotonic,
) -> Series:
    """Warm-up, then up to `runs` measured runs of ONE query (used when the two sides cannot be interleaved,
    e.g. before and after an index exists). The first warm-up run doubles as a pre-flight: if it fails, nothing else runs."""
    out = Series()
    started = clock()
    for _ in range(warmup):
        ms, rows = execute(sql)
        out.warmup_ms.append(ms)
        out.rows = rows
    for _ in range(runs):
        if clock() - started > budget_s:
            out.stopped_early = True
            break
        ms, rows = execute(sql)
        out.runs_ms.append(ms)
        out.rows = rows
    return out


def make_executor(session: TargetSession, db: str, timeout_s: int, side_names: dict[str, str]):
    def execute(sql: str) -> tuple[float, int]:
        statement = sql.strip().rstrip(";")
        with readonly_connection(session, db, timeout_s) as raw:
            streaming = raw.execution_options(stream_results=True)
            start = time.perf_counter()
            try:
                result = streaming.exec_driver_sql(statement)
                rows = 0
                while True:
                    chunk = result.fetchmany(FETCH_CHUNK)
                    if not chunk:
                        break
                    rows += len(chunk)
            except DBAPIError as exc:
                failure = translate_db_error(exc, timeout_s)
                side = side_names.get(sql, "A query")
                raise QueryFailed(f"{side} could not be benchmarked: {failure}", failure.code) from None
            ms = (time.perf_counter() - start) * 1000
        return ms, rows
    return execute


def _side(label: str, sql: str, run_stats, rows: int, plan: PlanAnalysis | None, analyze_ms: float | None) -> SideResult:
    s = plan.summary if plan else None
    return SideResult(
        label=label, sql=sql, stats=run_stats, rows_returned=rows,
        est_rows_examined=plan.estimated.rows_examined if plan else None,
        actual_rows_read=plan.actual.rows_read_from_tables if plan and plan.actual else None,
        explain_analyze_ms=analyze_ms,
        indexes_used=s.indexes_used if s else [], full_table_scans=s.full_table_scans if s else [],
        full_index_scans=s.full_index_scans if s else [], uses_filesort=s.uses_filesort if s else False,
        uses_temporary_table=s.uses_temporary_table if s else False,
        access=[PlanAccess(table=t.table, access_type=t.access_type, key=t.key) for t in plan.tables] if plan else [],
    )


def _plan_for(session: TargetSession, db: str, sql: str) -> tuple[PlanAnalysis | None, float | None]:
    """EXPLAIN ANALYZE gives estimated and actual rows. If it fails or times out, fall back to plain EXPLAIN."""
    try:
        plan = plan_service.explain_analyze(session, sql, db, confirm=True)
        return plan, plan.actual.time_ms if plan.actual else None
    except (QueryFailed, DBAPIError):
        pass
    try:
        return plan_service.explain_estimate(session, sql, db), None
    except Exception:
        return None, None


def run_benchmark(session: TargetSession, optimization_id: int, confirm: bool, runs: int | None = None) -> BenchmarkResult:
    row = optimization_store.load_rewrite(optimization_id)
    if row["equivalence"] != "VERIFIED":
        reason = "mismatch" if row["equivalence"] == "MISMATCH" else "not_verified"
        raise BenchmarkNotAllowed(reason, benchmark_store.blocked_reason(row["status"], row["equivalence"]))
    if row["status"] != "APPROVED":
        raise BenchmarkNotAllowed("not_approved", benchmark_store.blocked_reason(row["status"], row["equivalence"]))

    if runs is None:
        runs = get_int_setting("benchmark_runs", 5)
    runs = max(MIN_RUNS, min(MAX_RUNS, runs))
    if not confirm:
        raise ConfirmationRequired(
            f"A benchmark runs the original and the suggested query {WARMUP_RUNS + runs} times each against your database "
            f"(read-only, each run limited to {settings.query_timeout_seconds}s, at most {int(BENCH_BUDGET_SECONDS)}s in total), "
            "plus one EXPLAIN ANALYZE of each."
        )

    original_sql, optimized_sql = row["original_sql"], row["suggested_sql"]
    for label, sql in (("original", original_sql), ("suggested", optimized_sql)):
        _, validation = validate_sql(sql)
        if not validation.executable:
            raise QueryRejected([f"The {label} query is not a read-only SELECT: " + " ".join(validation.problems)])
    db = check_database(session, row["database_name"])

    execute = make_executor(session, db, settings.query_timeout_seconds,
                            {original_sql: "The original query", optimized_sql: "The optimized query"})
    rounds = run_rounds(execute, original_sql, optimized_sql, runs, WARMUP_RUNS, BENCH_BUDGET_SECONDS)

    plan_o, analyze_o = _plan_for(session, db, original_sql)
    plan_p, analyze_p = _plan_for(session, db, optimized_sql)

    done = len(rounds.original_ms)
    if done >= stats.MIN_ROUNDS:
        verdict = stats.judge(rounds.original_ms, rounds.optimized_ms)
        o_stats = stats.run_stats(rounds.original_ms, rounds.warmup_original)
        p_stats = stats.run_stats(rounds.optimized_ms, rounds.warmup_optimized)
    else:
        verdict = stats.Verdict("insufficient_data", False, 0.0, 0.0, 0.0, None)
        o_stats = stats.run_stats(rounds.original_ms, rounds.warmup_original)
        p_stats = stats.run_stats(rounds.optimized_ms, rounds.warmup_optimized)

    rows_match = rounds.rows_original == rounds.rows_optimized
    explanation, caveats = stats.explain_result(
        verdict, o_stats, p_stats, rows_match,
        plan_o.estimated.rows_examined if plan_o else None, plan_p.estimated.rows_examined if plan_p else None,
        done, WARMUP_RUNS,
    )
    if rounds.stopped_early:
        caveats.insert(0, f"The time budget ({int(BENCH_BUDGET_SECONDS)}s) ran out after {done} of {runs} planned runs, so fewer runs were used.")
    if plan_o is None or plan_o.actual is None or plan_p is None or plan_p.actual is None:
        caveats.append("Actual rows read could not be measured for one of the queries (EXPLAIN ANALYZE did not complete), so only estimates are shown for it.")

    result = BenchmarkResult(
        optimization_id=optimization_id, query_id=row["query_id"], database=db,
        measured_at=datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        runs=done, warmup_runs=WARMUP_RUNS,
        original=_side("original", original_sql, o_stats, rounds.rows_original, plan_o, analyze_o),
        optimized=_side("optimized", optimized_sql, p_stats, rounds.rows_optimized, plan_p, analyze_p),
        delta_ms=verdict.delta_ms, improvement_pct=verdict.improvement_pct, median_improvement_pct=verdict.median_improvement_pct,
        speedup=verdict.speedup, verdict=verdict.verdict, significant=verdict.significant, rows_match=rows_match,
        stopped_early=rounds.stopped_early, explanation=explanation, caveats=caveats,
    )
    result.id = benchmark_store.save_result(result)
    return result
