"""Index Impact Simulator: measure a query before and after a REAL index, then let the user drop it again.

The index is real. This is the one feature that changes the user's database, so it is gated like this:
  * only an APPROVED index recommendation can be simulated, and only after confirm=true (the page shows the exact statement);
  * the browser never sends SQL: the statements come from index_ddl, built from the stored recommendation;
  * everything that can be checked without changing anything is checked first (table, columns, name clash, an equivalent
    index, size cap, a baseline run of the query). If any of it fails, no index is created;
  * after the index exists, a failure leaves it in place and says so; QueryLens never drops an index on its own;
  * only an index QueryLens created (status APPLIED, same columns) can be dropped, and only after confirm=true.

Sequence of run_simulation: gates -> baseline runs + "before" plan -> conflicts re-checked -> CREATE INDEX ->
mark APPLIED -> "after" plan and runs -> same-results check -> verdict (the Phase 9 judge) -> save.
"""
import datetime
import json
import threading

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.analyzers.sql_parser import parse_sql
from app.analyzers.validator import validate_sql
from app.database.config import settings
from app.database.meta import get_meta_engine
from app.database.session_store import TargetSession
from app.schemas.benchmark import MAX_RUNS, MIN_RUNS, BenchmarkResult, RunStats
from app.schemas.plan import PlanAnalysis
from app.schemas.simulator import (
    Conflict, DropResult, ExistingIndex, IndexCandidate, SimulationLimits, SimulationPreview,
)
from app.services import benchmark_service as bench
from app.services import benchmark_stats as stats
from app.services import benchmark_store, index_ddl, recommendation_store
from app.services.optimization_service import EQUIV_MAX_ROWS, _fetch, compare_result_sets
from app.services.query_executor import QueryFailed, QueryRejected, check_database
from app.services.settings_service import get_int_setting

_busy = threading.Lock()  # one simulation or drop at a time: two index builds at once would also disturb each other's timings


class ConfirmationRequired(Exception):
    pass


class SimulationNotAllowed(Exception):
    """A gate said no. Nothing was changed in the user's database."""

    def __init__(self, reason: str, message: str):
        super().__init__(message)
        self.reason = reason


class SimulationBusy(Exception):
    pass


class SimulationFailed(Exception):
    """Something went wrong around the CREATE INDEX. `index_created` says what the database looks like now (None = unknown)."""

    def __init__(self, message: str, index_created: bool | None, status: str | None):
        super().__init__(message)
        self.index_created = index_created
        self.status = status


def limits() -> SimulationLimits:
    return SimulationLimits(
        max_table_rows=index_ddl.MAX_TABLE_ROWS, lock_wait_seconds=index_ddl.LOCK_WAIT_SECONDS,
        query_timeout_seconds=settings.query_timeout_seconds, max_compare_rows=EQUIV_MAX_ROWS,
        default_runs=get_int_setting("benchmark_runs", 5),
    )


# ---------------------------------------------------------------------------- candidates and preview

def candidates(limit: int = 100) -> list[IndexCandidate]:
    with get_meta_engine().connect() as conn:
        rows = conn.execute(
            text("SELECT o.optimization_id, o.status, o.original_sql, o.details_json, q.database_name "
                 "FROM optimization_history o JOIN query_history q ON q.query_id = o.query_id "
                 "WHERE o.kind = 'INDEX' AND o.status IN ('APPROVED', 'APPLIED') ORDER BY o.optimization_id DESC LIMIT :n"),
            {"n": limit},
        ).mappings().all()
        counts = {
            r["optimization_id"]: r["n"] for r in conn.execute(
                text("SELECT optimization_id, COUNT(*) AS n FROM performance_metrics GROUP BY optimization_id")).mappings()
        }
    out = []
    for r in rows:
        d = json.loads(r["details_json"]) if r["details_json"] else {}
        oid = r["optimization_id"]
        last = benchmark_store.history(oid, 1) if counts.get(oid) else []
        out.append(IndexCandidate(
            optimization_id=oid, index_name=d.get("index_name", "?"), table=d.get("table", "?"),
            columns=[c.get("name", "?") for c in d.get("columns", [])], database=r["database_name"],
            query_text=r["original_sql"] or "", status=r["status"], benefit_level=(d.get("benefit") or {}).get("level"),
            simulation_count=counts.get(oid, 0), last_simulation=last[0] if last else None,
        ))
    return out


def _status_block(status: str) -> str | None:
    if status == "APPLIED":
        return "QueryLens already created this index. Drop it first to simulate again."
    if status != "APPROVED":
        return "Approve this recommendation first (Recommendations page). QueryLens never creates an index you have not approved."
    return None


def preview(session: TargetSession, optimization_id: int) -> SimulationPreview:
    row = recommendation_store.load_index(optimization_id)
    try:
        spec = index_ddl.spec_from_details(row["details"])
    except index_ddl.DDLRefused as exc:
        raise SimulationNotAllowed("invalid", str(exc)) from None
    db = check_database(session, row["database_name"])
    state = index_ddl.read_state(session, db, spec)
    status = row["status"]
    applied = status == "APPLIED"
    conflicts = [] if applied else index_ddl.conflicts_for_create(state, spec)
    block = _status_block(status) or (conflicts[0].message if conflicts else None)
    matches = index_ddl.index_matches(state, spec)
    exists = index_ddl.index_exists(state, spec)
    can_drop = applied and (matches or not exists)
    if applied and exists and not matches:
        block = f"An index named '{spec.index_name}' exists but not with the columns QueryLens created, so QueryLens will not drop it."
    elif applied and not exists:
        block = "The index is no longer in the database (it was dropped outside QueryLens). Resetting its status changes nothing in your database."
    return SimulationPreview(
        optimization_id=optimization_id, database=db, table=spec.table, index_name=spec.index_name, columns=spec.column_names,
        query_text=row["original_sql"] or "", status=status,
        create_statement=index_ddl.build_create(spec), drop_statement=index_ddl.build_drop(spec),
        table_exists=state.table_exists, engine=state.engine, table_rows_estimate=state.est_rows,
        existing_indexes=[ExistingIndex(name=n, columns=c) for n, c in state.indexes.items()],
        index_exists_now=exists, created_by_querylens=applied and matches,
        conflicts=[Conflict(code=c.code, message=c.message) for c in conflicts],
        can_simulate=status == "APPROVED" and not conflicts, can_drop=can_drop, blocked_reason=block, limits=limits(),
    )


# ---------------------------------------------------------------------------- wording and comparison (pure)

def index_used(plan: PlanAnalysis | None, index_name: str) -> bool | None:
    if plan is None:
        return None
    return any(t.key and t.key.lower() == index_name.lower() for t in plan.tables)


def explain_index_result(
    v: stats.Verdict, before: RunStats, after: RunStats, index_name: str, runs: int, rows_match: bool,
    results_identical: bool | None, used_after: bool | None, results_note: str | None, stopped_early: bool,
) -> tuple[str, list[str]]:
    """Plain-English explanation and caveats. Never claims more than the measurements support."""
    caveats: list[str] = []
    if v.verdict == "insufficient_data" and (not rows_match or results_identical is False):
        text_ = ("The query returned different results before and after the index, so its speed cannot be compared and no "
                 "conclusion is drawn. An index should never change what a query returns; check that the data was not being "
                 "changed while the simulation ran.")
    elif v.verdict == "insufficient_data":
        text_ = (f"The query was too slow to measure reliably within the time budget, so fewer than {stats.MIN_ROUNDS} runs were "
                 "measured on one side. No conclusion is drawn.")
    elif v.verdict == "faster":
        text_ = (f"Over {runs} measured runs the query averaged {after.mean_ms:g} ms with the index against {before.mean_ms:g} ms "
                 f"without it: {v.improvement_pct:g}% faster ({v.speedup:g}x). The difference is larger than the run-to-run "
                 "variation, so it is unlikely to be chance.")
    elif v.verdict == "slower":
        text_ = (f"Over {runs} measured runs the query averaged {after.mean_ms:g} ms with the index against {before.mean_ms:g} ms "
                 f"without it: {abs(v.improvement_pct):g}% SLOWER. This index did not help this query on this data. Consider "
                 "dropping it: it also costs disk space and slows writes.")
    else:
        text_ = (f"No improvement can be claimed. The averages were {before.mean_ms:g} ms without the index and {after.mean_ms:g} ms "
                 f"with it, a difference of {abs(v.delta_ms):g} ms, which is within the normal run-to-run variation (spread "
                 f"{before.stdev_ms:g} ms and {after.stdev_ms:g} ms) or under {stats.MIN_RELATIVE_CHANGE * 100:g}%. The index made no "
                 "practical difference to this query.")
    if used_after is False:
        caveats.append(f"MySQL did not choose the new index '{index_name}' in the plan after it was created, so a timing difference "
                       "is not explained by the index.")
    elif used_after is None:
        caveats.append("The execution plan after the index could not be read, so it is not confirmed that MySQL used the index.")
    elif v.verdict == "faster":
        caveats.append(f"The plan after the index uses '{index_name}'.")
    if results_note:
        caveats.append(results_note)
    caveats.append("One warm-up run per phase was executed and discarded, so MySQL's buffer pool was warm for the measured runs on both "
                   "sides. A cold start would be slower both before and after.")
    if before.cv_pct > stats.HIGH_VARIABILITY_CV or after.cv_pct > stats.HIGH_VARIABILITY_CV:
        caveats.append(f"The timings were noisy (spread {max(before.cv_pct, after.cv_pct):g}% of the mean). Other activity on the machine "
                       "can cause this; run it again or with more runs before relying on a small difference.")
    if max(before.mean_ms, after.mean_ms) < 5:
        caveats.append("The query runs in a few milliseconds, where timer resolution and system noise are a large share of the time.")
    if stopped_early:
        caveats.append(f"The {int(bench.BENCH_BUDGET_SECONDS)}s time budget ran out in one phase, so fewer runs than planned were used.")
    caveats.append("The cost of keeping the index up to date (slower INSERT, UPDATE and DELETE) and its disk space were NOT measured; "
                   "every extra index has both costs.")
    caveats.append("Results describe this database, this data and this moment. The before and after runs happen one after the other, "
                   "not interleaved, because the index can only exist in one of the two states at a time.")
    return text_, caveats


def compare_before_after(before, after, sql: str, rows_before: int, rows_after: int) -> tuple[bool | None, str | None]:
    """Full same-results check when both results fit under the cap; otherwise only the row counts were compared."""
    if before is None or after is None:
        return None, "The full results could not be fetched for a same-results check, so only the row counts were compared."
    (cols_b, rows_b, trunc_b), (cols_a, rows_a, trunc_a) = before, after
    if trunc_b or trunc_a:
        return None, (f"The result has more than {EQUIV_MAX_ROWS:,} rows, so only the row counts were compared "
                      f"({rows_before:,} before, {rows_after:,} after), not every value.")
    stmt = parse_sql(sql).statements[0]
    has_order = bool(hasattr(stmt, "args") and stmt.args.get("order"))
    eq = compare_result_sets(cols_b, rows_b, cols_a, rows_a, has_order)
    if eq.status == "VERIFIED":
        return True, f"Same results before and after the index: {len(rows_b):,} rows, same columns" + (
            ", same order." if has_order and rows_b == rows_a else ".") + " Checked on the current data only."
    return False, (f"The results DIFFER before and after the index (before {len(rows_b):,} rows, after {len(rows_a):,} rows). "
                   "An index should never change a query's results.")


def _fetch_quietly(session: TargetSession, db: str, sql: str):
    try:
        return _fetch(session, db, sql)
    except (QueryFailed, DBAPIError):
        return None


# ---------------------------------------------------------------------------- run

def _gate(session: TargetSession, row: dict) -> tuple[index_ddl.IndexSpec, str, str, index_ddl.LiveState]:
    block = _status_block(row["status"])
    if block:
        raise SimulationNotAllowed("already_applied" if row["status"] == "APPLIED" else "not_approved", block)
    try:
        spec = index_ddl.spec_from_details(row["details"])
    except index_ddl.DDLRefused as exc:
        raise SimulationNotAllowed("invalid", str(exc)) from None
    sql = row["original_sql"] or ""
    _, validation = validate_sql(sql)
    if not validation.executable:
        raise QueryRejected(["The query is not a read-only SELECT: " + " ".join(validation.problems)])
    db = check_database(session, row["database_name"])
    state = index_ddl.read_state(session, db, spec)
    conflicts = index_ddl.conflicts_for_create(state, spec)
    if conflicts:
        raise SimulationNotAllowed(conflicts[0].code, " ".join(c.message for c in conflicts) + " No index was created.")
    return spec, sql, db, state


def _state_after_failed_ddl(session: TargetSession, db: str, spec: index_ddl.IndexSpec) -> bool | None:
    try:
        return index_ddl.index_matches(index_ddl.read_state(session, db, spec), spec)
    except Exception:
        return None


def run_simulation(session: TargetSession, optimization_id: int, confirm: bool, runs: int | None = None) -> BenchmarkResult:
    row = recommendation_store.load_index(optimization_id)
    spec, sql, db, _ = _gate(session, row)
    runs = max(MIN_RUNS, min(MAX_RUNS, runs if runs is not None else get_int_setting("benchmark_runs", 5)))
    create_sql = index_ddl.build_create(spec)
    if not confirm:
        raise ConfirmationRequired(
            f"This will CREATE A REAL INDEX in your database '{db}': {create_sql}. Before that, QueryLens runs your query "
            f"{bench.WARMUP_RUNS + runs} times (read-only, each run limited to {settings.query_timeout_seconds}s); after it, the same "
            f"again, plus one EXPLAIN ANALYZE each time. The index stays in the database until you drop it."
        )
    if not _busy.acquire(blocking=False):
        raise SimulationBusy()
    try:
        return _simulate(session, row, spec, sql, db, runs, create_sql)
    finally:
        _busy.release()


def _simulate(session, row, spec, sql, db, runs, create_sql) -> BenchmarkResult:
    oid = row["optimization_id"]
    execute = bench.make_executor(session, db, settings.query_timeout_seconds, {sql: "The query"})

    # ---- before: nothing in the database has changed yet, so any failure here leaves it untouched
    try:
        before = bench.run_series(execute, sql, runs, bench.WARMUP_RUNS, bench.BENCH_BUDGET_SECONDS)
    except QueryFailed as exc:
        raise SimulationNotAllowed("baseline_failed", f"{exc} The query has to run on its own first, so no index was created and nothing was changed.") from None
    except DBAPIError:
        raise SimulationNotAllowed("connection", "The database connection failed before the index was created. Nothing was changed.") from None
    if len(before.runs_ms) < stats.MIN_ROUNDS:
        raise SimulationNotAllowed(
            "too_slow",
            f"The query is too slow to measure reliably: only {len(before.runs_ms)} measured run(s) finished in the "
            f"{int(bench.BENCH_BUDGET_SECONDS)}s budget and at least {stats.MIN_ROUNDS} are needed. No index was created and nothing was changed.")
    plan_b, analyze_b = bench._plan_for(session, db, sql)
    full_b = _fetch_quietly(session, db, sql)

    # ---- re-check the live state right before changing anything
    try:
        state = index_ddl.read_state(session, db, spec)
    except DBAPIError:
        raise SimulationNotAllowed("connection", "The database could not be checked before creating the index. Nothing was changed.") from None
    conflicts = index_ddl.conflicts_for_create(state, spec)
    if conflicts:
        raise SimulationNotAllowed(conflicts[0].code, " ".join(c.message for c in conflicts) + " No index was created.")

    # ---- the one change to the user's database
    try:
        index_ddl.run_ddl(session, db, create_sql, "create an index")
    except QueryFailed as exc:
        exists = _state_after_failed_ddl(session, db, spec)
        if exists:
            recommendation_store.set_applied(oid, True)
            raise SimulationFailed(f"{exc} The index '{spec.index_name}' does exist now. Use Drop index to remove it.", True, "APPLIED") from None
        if exists is None:
            raise SimulationFailed(f"{exc} QueryLens could not check whether the index exists; look at the table's indexes before trying again.", None, None) from None
        raise SimulationFailed(f"{exc} The index was not created and nothing was changed.", False, row["status"]) from None
    recommendation_store.set_applied(oid, True)

    # ---- after: the index exists now, so a failure leaves it in place and says so
    try:
        after = bench.run_series(execute, sql, runs, bench.WARMUP_RUNS, bench.BENCH_BUDGET_SECONDS)
        plan_a, analyze_a = bench._plan_for(session, db, sql)
        full_a = _fetch_quietly(session, db, sql)
    except Exception as exc:  # noqa: BLE001 - whatever happens here, the user must be told the index exists
        reason = str(exc) if isinstance(exc, QueryFailed) else f"the connection failed ({type(exc).__name__})."
        raise SimulationFailed(
            f"The index '{spec.index_name}' was created, but measuring the query after it failed: {reason} No result was saved. "
            "The index is still in your database; use Drop index to remove it.", True, "APPLIED") from None

    rows_match = before.rows == after.rows
    identical, results_note = compare_before_after(full_b, full_a, sql, before.rows, after.rows)
    done = min(len(before.runs_ms), len(after.runs_ms))
    comparable = rows_match and identical is not False
    if done >= stats.MIN_ROUNDS and comparable:
        verdict = stats.judge(before.runs_ms, after.runs_ms)
    else:
        verdict = stats.Verdict("insufficient_data", False, 0.0, 0.0, 0.0, None)
    o_stats = stats.run_stats(before.runs_ms, before.warmup_ms)
    p_stats = stats.run_stats(after.runs_ms, after.warmup_ms)
    explanation, caveats = explain_index_result(
        verdict, o_stats, p_stats, spec.index_name, done, rows_match, identical, index_used(plan_a, spec.index_name),
        results_note, before.stopped_early or after.stopped_early,
    )
    if plan_b is None or plan_b.actual is None or plan_a is None or plan_a.actual is None:
        caveats.append("Actual rows read could not be measured for one of the phases (EXPLAIN ANALYZE did not complete), so only estimates are shown for it.")

    result = BenchmarkResult(
        optimization_id=oid, query_id=row["query_id"], database=db,
        measured_at=datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"), runs=done, warmup_runs=bench.WARMUP_RUNS,
        original=bench._side("original", sql, o_stats, before.rows, plan_b, analyze_b),
        optimized=bench._side("optimized", sql, p_stats, after.rows, plan_a, analyze_a),
        delta_ms=verdict.delta_ms, improvement_pct=verdict.improvement_pct, median_improvement_pct=verdict.median_improvement_pct,
        speedup=verdict.speedup, verdict=verdict.verdict, significant=verdict.significant, rows_match=rows_match,
        stopped_early=before.stopped_early or after.stopped_early, explanation=explanation, caveats=caveats,
        kind="INDEX", index_name=spec.index_name, index_table=spec.table, index_columns=spec.column_names,
        create_sql=create_sql, results_identical=identical, results_note=results_note,
    )
    try:
        result.id = benchmark_store.save_result(result)
    except Exception:  # noqa: BLE001
        raise SimulationFailed(
            f"The index '{spec.index_name}' was created and measured, but the result could not be saved in QueryLens's own database. "
            "The index is still in your database; use Drop index to remove it.", True, "APPLIED") from None
    return result


# ---------------------------------------------------------------------------- drop

def drop_index(session: TargetSession, optimization_id: int, confirm: bool) -> DropResult:
    row = recommendation_store.load_index(optimization_id)
    if row["status"] != "APPLIED":
        raise SimulationNotAllowed("not_applied", "QueryLens did not create this index (its status is not Applied), so it will not drop it.")
    try:
        spec = index_ddl.spec_from_details(row["details"])
    except index_ddl.DDLRefused as exc:
        raise SimulationNotAllowed("invalid", str(exc)) from None
    db = check_database(session, row["database_name"])
    state = index_ddl.read_state(session, db, spec)
    if not index_ddl.index_exists(state, spec):
        recommendation_store.set_applied(optimization_id, False)
        return DropResult(optimization_id=optimization_id, status="APPROVED", dropped=False,
                          message=f"The index '{spec.index_name}' is no longer in the database, so nothing was dropped. Its status is back to Approved.")
    if not index_ddl.index_matches(state, spec):
        raise SimulationNotAllowed("different_index", f"An index named '{spec.index_name}' exists but not with the columns QueryLens created, so it will not be dropped.")
    drop_sql = index_ddl.build_drop(spec)
    if not confirm:
        raise ConfirmationRequired(f"This will DROP the index you created in '{db}': {drop_sql}. Queries that rely on it will get slower again. "
                                   "Your saved simulation results are kept.")
    if not _busy.acquire(blocking=False):
        raise SimulationBusy()
    try:
        try:
            index_ddl.run_ddl(session, db, drop_sql, "drop an index")
        except QueryFailed as exc:
            still = _state_after_failed_ddl(session, db, spec)
            if still is False:  # the statement did not report success, but the index is gone
                recommendation_store.set_applied(optimization_id, False)
                return DropResult(optimization_id=optimization_id, status="APPROVED", dropped=True,
                                  message=f"The index '{spec.index_name}' was dropped.")
            raise QueryFailed(f"{exc} " + ("The index was not dropped." if still else "QueryLens could not check whether it was dropped."), exc.code) from None
        recommendation_store.set_applied(optimization_id, False)
    finally:
        _busy.release()
    return DropResult(optimization_id=optimization_id, status="APPROVED", dropped=True,
                      message=f"The index '{spec.index_name}' was dropped. The recommendation is Approved again, so it can be simulated again.")
