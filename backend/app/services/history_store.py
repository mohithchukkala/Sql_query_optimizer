"""Writes the query history (querylens_meta.query_history). Never stores a password.

One row per distinct query text per database. Each analysis or execution refreshes that row:
  * the plan estimate columns are only overwritten when the new call actually has an estimate,
  * the measured time is only overwritten by a new measurement, and always together with where it came from
    (actual_time_source: RUN = run in the editor, EXPLAIN_ANALYZE = engine-measured, BENCHMARK = mean of repeated runs).
"""
import json
import logging

from sqlalchemy import text

from app.analyzers.sql_parser import extract, parse_sql
from app.analyzers.validator import validate_sql
from app.database.meta import get_meta_engine
from app.database.session_store import TargetSession
from app.schemas.query import ParsedQuery
from app.services.query_executor import check_database
from app.services.recommendation_store import query_hash

log = logging.getLogger("querylens.history")

# TIMEOUT is not a measurement: the query was stopped by the time limit, so actual_time_ms holds that limit as a LOWER
# BOUND ("at least this long"). Averages and maxima must leave it out (see dashboard_service).
SOURCES = ("RUN", "EXPLAIN_ANALYZE", "BENCHMARK", "TIMEOUT")
KINDS = ("SIMPLE", "JOIN", "SUBQUERY", "AGGREGATE", "SET_OPERATION")


def classify(parsed: ParsedQuery) -> str:
    """The query's shape, from what the parser found. The first match wins."""
    if parsed.set_operation:
        return "SET_OPERATION"
    if parsed.subqueries:
        return "SUBQUERY"
    if parsed.joins:
        return "JOIN"
    if parsed.aggregates or parsed.group_by:
        return "AGGREGATE"
    return "SIMPLE"


def plan_summary_of(plan) -> dict:
    """The few plan facts the history keeps, from a PlanAnalysis."""
    return {
        "est_cost": plan.estimated.query_cost, "est_rows": plan.estimated.rows_examined,
        "used_index": plan.summary.uses_index, "full_scan": bool(plan.summary.full_table_scans),
    }


def record(
    session: TargetSession, database: str, sql: str, *, plan_summary: dict | None = None,
    time_ms: float | None = None, rows: int | None = None, source: str | None = None,
) -> int | None:
    """Create or refresh the history row for this query. Returns its id, or None for anything that is not a read-only SELECT."""
    if time_ms is not None and source not in SOURCES:
        raise ValueError(f"A measured time needs a source, one of {SOURCES}.")
    outcome, validation = validate_sql(sql)
    if not validation.executable:
        return None
    parsed = extract(outcome.statements[0])
    plan = plan_summary or {}
    params = {
        "cid": session.connection_id, "db": database, "sql": sql, "hash": query_hash(parsed.normalized_sql, database),
        "tables": json.dumps([t.name for t in parsed.tables]), "parse": json.dumps(parsed.model_dump()), "kind": classify(parsed),
        "cost": plan.get("est_cost"), "erows": plan.get("est_rows"), "used": plan.get("used_index"), "scan": plan.get("full_scan"),
        "t": time_ms, "r": rows, "src": source,
    }
    measured = time_ms is not None
    with get_meta_engine().begin() as conn:
        existing = conn.execute(
            text("SELECT query_id FROM query_history WHERE query_hash = :hash AND database_name = :db LIMIT 1"), params
        ).scalar()
        if existing:
            conn.execute(
                text("UPDATE query_history SET query_text = :sql, analyzed_at = CURRENT_TIMESTAMP, tables_json = :tables, "
                     "parse_json = :parse, query_kind = :kind, est_cost = COALESCE(:cost, est_cost), "
                     "est_rows = COALESCE(:erows, est_rows), used_index = COALESCE(:used, used_index), "
                     "full_scan = COALESCE(:scan, full_scan)"
                     + (f", actual_time_ms = :t, actual_rows = {'NULL' if source == 'TIMEOUT' else 'COALESCE(:r, actual_rows)'}, "
                        "actual_time_source = :src, executed_at = CURRENT_TIMESTAMP" if measured else "")
                     + " WHERE query_id = :qid"),
                {**params, "qid": existing},
            )
            return int(existing)
        res = conn.execute(
            text("INSERT INTO query_history (connection_id, database_name, query_text, query_hash, statement_type, tables_json, "
                 "parse_json, query_kind, est_cost, est_rows, used_index, full_scan, actual_time_ms, actual_rows, "
                 "actual_time_source, executed_at) VALUES (:cid, :db, :sql, :hash, 'SELECT', :tables, :parse, :kind, :cost, "
                 ":erows, :used, :scan, :t, :r, :src, " + ("CURRENT_TIMESTAMP" if measured else "NULL") + ")"),
            params,
        )
        return int(res.lastrowid)


def record_timeout(session: TargetSession, sql: str, database: str | None, exc: Exception) -> None:
    """If `exc` is a time-limit stop, save the query as 'at least <limit> ms'. Anything else is ignored."""
    timeout_s = getattr(exc, "timeout_s", None)
    if timeout_s is None:
        return
    try:
        db = check_database(session, database)
    except Exception:  # noqa: BLE001
        return
    record_quietly(session, db, sql, time_ms=float(timeout_s) * 1000.0, source="TIMEOUT")


def record_quietly(*args, **kwargs) -> None:
    """History is a convenience: a failure to save must never break the analysis or the query run that triggered it."""
    try:
        record(*args, **kwargs)
    except Exception:  # noqa: BLE001
        log.warning("Could not save the query to the history", exc_info=True)


def backfill_kinds() -> int:
    """Classify saved queries that predate the query_kind column. Returns how many were classified."""
    done = 0
    with get_meta_engine().begin() as conn:
        rows = conn.execute(text("SELECT query_id, query_text FROM query_history WHERE query_kind IS NULL")).all()
        for qid, sql in rows:
            outcome = parse_sql(sql)
            if outcome.errors or not outcome.statements:
                continue
            conn.execute(text("UPDATE query_history SET query_kind = :k WHERE query_id = :q"),
                         {"k": classify(extract(outcome.statements[0])), "q": qid})
            done += 1
    return done
