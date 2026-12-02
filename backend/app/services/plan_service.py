"""Runs EXPLAIN / EXPLAIN ANALYZE on validated SELECTs and assembles the analysis.

Plain EXPLAIN never executes the query. EXPLAIN ANALYZE does, so it is gated:
the server re-estimates the work itself and demands confirmation for expensive queries
(the client's opinion is never trusted), and it runs inside the same read-only, time-limited
connection as normal execution.
"""
import time

from sqlalchemy.exc import DBAPIError

from app.analyzers import plan_analyzer as pa
from app.analyzers.sql_parser import extract
from app.analyzers.validator import validate_sql
from app.database.config import settings
from app.database.session_store import TargetSession
from app.schemas.plan import EstimatedMetrics, Gate, PlanAnalysis
from app.services.query_executor import QueryFailed, QueryRejected, check_database, readonly_connection, translate_db_error
from app.services.settings_service import get_int_setting

DEFAULT_ROW_LIMIT = 200_000


class ConfirmationRequired(Exception):
    def __init__(self, gate: Gate):
        super().__init__(gate.reason)
        self.gate = gate


def _prepare(sql: str, database: str | None, session: TargetSession):
    outcome, validation = validate_sql(sql)
    if not validation.executable:
        raise QueryRejected(validation.problems)
    db = check_database(session, database)
    statement = sql.strip().rstrip(";").rstrip()
    conditions = extract(outcome.statements[0]).where
    return db, statement, conditions


def _scalar_text(result) -> str:
    row = result.fetchone()
    return str(row[0]) if row else ""


def _gate(session: TargetSession, rows_examined: int | None, row_limit: int | None) -> Gate:
    limit = row_limit if row_limit is not None else get_int_setting("explain_analyze_row_limit", DEFAULT_ROW_LIMIT)
    if not session.supports_explain_analyze:
        return Gate(
            estimated_rows_examined=rows_examined, threshold_rows=limit, needs_confirmation=False,
            analyze_available=False, reason="EXPLAIN ANALYZE needs MySQL 8.0.18 or newer.",
        )
    needs = rows_examined is not None and rows_examined > limit
    if needs:
        reason = (
            f"EXPLAIN ANALYZE actually runs the query. The optimizer estimates it will examine about "
            f"{rows_examined:,} rows, above your limit of {limit:,}, so it may be slow."
        )
    else:
        reason = "EXPLAIN ANALYZE actually runs the query (read-only, with the time limit). The estimated work is within your limit."
    return Gate(
        estimated_rows_examined=rows_examined, threshold_rows=limit, needs_confirmation=needs,
        analyze_available=True, reason=reason,
    )


def explain_estimate(session: TargetSession, sql: str, database: str | None, row_limit: int | None = None) -> PlanAnalysis:
    db, statement, conditions = _prepare(sql, database, session)
    timeout_s = settings.query_timeout_seconds
    with readonly_connection(session, db, timeout_s) as raw:
        try:
            json_text = _scalar_text(raw.exec_driver_sql(f"EXPLAIN FORMAT=JSON {statement}"))
            tree_text = _scalar_text(raw.exec_driver_sql(f"EXPLAIN FORMAT=TREE {statement}"))
        except DBAPIError as exc:
            raise translate_db_error(exc, timeout_s) from None

    plan_json = pa.loads_plan(json_text)
    parsed = pa.parse_json_plan(plan_json, db)
    nodes = pa.parse_tree(tree_text)
    return PlanAnalysis(
        mode="estimate",
        database=db,
        server_version=session.server_version,
        tables=parsed["tables"],
        tree=nodes,
        tree_text=tree_text,
        plan_json=plan_json,
        estimated=EstimatedMetrics(
            query_cost=parsed["query_cost"],
            query_cost_note="Optimizer cost units. An internal relative score, NOT seconds or milliseconds.",
            rows_examined=parsed["rows_examined"],
            rows_examined_note="Estimated rows MySQL expects to read, summed over all repeated lookups. An estimate, not a measurement.",
        ),
        actual=None,
        summary=pa.build_summary(parsed, nodes),
        findings=pa.build_findings(parsed, nodes, conditions),
        explanation=pa.explain_in_english(parsed, nodes),
        notes=parsed["messages"] + ["Plain EXPLAIN: the query was NOT run, so no actual time or rows are available."],
        gate=_gate(session, parsed["rows_examined"], row_limit),
    )


def explain_analyze(
    session: TargetSession, sql: str, database: str | None, confirm: bool = False, row_limit: int | None = None,
    timeout_s: int | None = None,
) -> PlanAnalysis:
    est = explain_estimate(session, sql, database, row_limit)
    if not est.gate.analyze_available:
        raise QueryFailed(est.gate.reason)
    if est.gate.needs_confirmation and not confirm:
        raise ConfirmationRequired(est.gate)

    timeout_s = timeout_s or settings.query_timeout_seconds
    db, statement, conditions = _prepare(sql, database, session)
    with readonly_connection(session, db, timeout_s) as raw:
        start = time.perf_counter()
        try:
            tree_text = _scalar_text(raw.exec_driver_sql(f"EXPLAIN ANALYZE {statement}"))
        except DBAPIError as exc:
            raise translate_db_error(exc, timeout_s) from None
        wall_ms = (time.perf_counter() - start) * 1000

    # When max_execution_time is hit, MySQL stops the query but still returns a half-finished plan
    # (rows=0, deeper steps "never executed") instead of an error. Those figures are not real
    # measurements, so a run that reached the limit is reported as a failure, never as a result.
    if wall_ms >= timeout_s * 1000:
        raise QueryFailed(
            f"Query stopped: it ran longer than the {timeout_s}s limit. MySQL returns an incomplete plan in that "
            "case, so no actual figures are shown. Use plain EXPLAIN, add a LIMIT, or narrow the query.",
            3024,
            timeout_s=timeout_s,
        )

    nodes = pa.parse_tree(tree_text)
    parsed = pa.parse_json_plan(est.plan_json, db)
    return est.model_copy(update={
        "mode": "analyze",
        "tree": nodes,
        "tree_text": tree_text,
        "actual": pa.actual_metrics(nodes, wall_ms),
        "summary": pa.build_summary(parsed, nodes),
        "explanation": pa.explain_in_english(parsed, nodes),
        "findings": pa.build_findings(parsed, nodes, conditions),
        "notes": parsed["messages"] + [
            "EXPLAIN ANALYZE: the query was executed. Actual figures are measurements; estimated figures are still the optimizer's guesses.",
            "Actual time is for one run and includes cold-cache effects; repeat runs (or the Phase 9 benchmark) to judge variation.",
        ],
    })
