"""Generates SQL rewrite suggestions, validates them without running them, and (on request) checks equivalence.

Nothing here runs a suggested query unless the user explicitly asks for an equivalence check:
  * analyze_rewrites: parse + read-only validation + plain EXPLAIN (EXPLAIN never executes the statement)
  * verify_rewrite:   runs the original and the suggestion, read-only, time-limited, row-capped, then compares results
"""
import datetime
from collections import Counter
from decimal import Decimal

from sqlalchemy.exc import DBAPIError

from app.analyzers.sql_parser import extract, parse_sql
from app.analyzers.validator import validate_sql
from app.database.config import settings
from app.database.session_store import TargetSession
from app.optimizers.advisories import Advice, advise
from app.optimizers.rewrite_rules import Catalog, generate_rewrites
from app.schemas.optimization import (
    DiscardedRewrite, Equivalence, OptimizationResult, PlanAccess, PlanComparison, PlanDigest, RewriteValidation, Suggestion,
)
from app.schemas.plan import PlanAnalysis
from app.services import optimization_store, plan_service, recommendation_store
from app.services.query_executor import QueryFailed, QueryRejected, check_database, readonly_connection, translate_db_error
from app.services.recommendation_service import _load_meta

EQUIV_MAX_ROWS = 20_000
SEVERITY_ORDER = {"high": 0, "medium": 1, "low": 2}
REWRITE_SEVERITY = "medium"


class ConfirmationRequired(Exception):
    pass


def plan_digest(plan: PlanAnalysis) -> PlanDigest:
    return PlanDigest(
        est_cost=plan.estimated.query_cost,
        est_rows_examined=plan.estimated.rows_examined,
        full_table_scans=plan.summary.full_table_scans,
        full_index_scans=plan.summary.full_index_scans,
        indexes_used=plan.summary.indexes_used,
        uses_filesort=plan.summary.uses_filesort,
        uses_temporary_table=plan.summary.uses_temporary_table,
        access=[PlanAccess(table=t.table, access_type=t.access_type, key=t.key) for t in plan.tables],
    )


def compare_plans(original: PlanDigest, suggested: PlanDigest) -> PlanComparison:
    a, b = original.est_rows_examined, suggested.est_rows_examined
    if a is None or b is None:
        verdict, text = "unknown", "The optimizer's row estimates are not available for one of the queries."
    elif b < a * 0.9:
        verdict, text = "lower_estimate", f"The optimizer estimates it will examine fewer rows ({b:,} instead of {a:,})."
    elif b > a * 1.1:
        verdict, text = "higher_estimate", f"The optimizer estimates it will examine more rows ({b:,} instead of {a:,}). This rewrite may not help."
    else:
        verdict, text = "same_estimate", f"The optimizer's estimate is about the same ({b:,} vs {a:,} rows)."
    fewer_scans = set(original.full_table_scans) - set(suggested.full_table_scans)
    if fewer_scans:
        text += f" Full table scan avoided on: {', '.join(sorted(fewer_scans))}."
    more_scans = set(suggested.full_table_scans) - set(original.full_table_scans)
    if more_scans:
        text += f" New full table scan on: {', '.join(sorted(more_scans))}."
    fewer_index_scans = set(original.full_index_scans) - set(suggested.full_index_scans)
    if fewer_index_scans:
        text += f" Full index scan avoided on: {', '.join(sorted(fewer_index_scans))}."
    more_index_scans = set(suggested.full_index_scans) - set(original.full_index_scans)
    if more_index_scans:
        text += f" New full index scan on: {', '.join(sorted(more_index_scans))}."
    text += " These are estimates, not measurements: a lower estimate suggests, but does not prove, less work."
    return PlanComparison(original=original, suggested=suggested, verdict=verdict, note=text)


def _validate_suggestion(session: TargetSession, db: str, sql: str) -> tuple[RewriteValidation, PlanAnalysis | None]:
    outcome = parse_sql(sql)
    if outcome.errors or len(outcome.statements) != 1:
        return RewriteValidation(syntax_ok=False, read_only_select=False, mysql_accepts=False,
                                 problems=["The generated SQL did not parse."]), None
    _, validation = validate_sql(sql)
    if not validation.executable:
        return RewriteValidation(syntax_ok=True, read_only_select=False, mysql_accepts=False, problems=validation.problems), None
    try:
        plan = plan_service.explain_estimate(session, sql, db)
    except (QueryFailed, QueryRejected, DBAPIError, ValueError) as exc:
        return RewriteValidation(syntax_ok=True, read_only_select=True, mysql_accepts=False,
                                 problems=[f"MySQL rejected the rewritten query: {exc}"]), None
    return RewriteValidation(syntax_ok=True, read_only_select=True, mysql_accepts=True), plan


def analyze_rewrites(session: TargetSession, sql: str, database: str | None) -> OptimizationResult:
    outcome, validation = validate_sql(sql)
    if not validation.executable:
        raise QueryRejected(validation.problems)
    db = check_database(session, database)
    stmt = outcome.statements[0]
    parsed = extract(stmt)
    original_pretty = stmt.sql(dialect="mysql", pretty=True)

    metas, notes = _load_meta(session, db, stmt)
    catalog = Catalog(metas)

    original_plan: PlanAnalysis | None = None
    try:
        original_plan = plan_service.explain_estimate(session, sql, db)
    except Exception:
        notes.append("The execution plan of the original query could not be read, so plan comparisons are unavailable.")
    original_digest = plan_digest(original_plan) if original_plan else None

    suggestions: list[Suggestion] = []
    discarded: list[DiscardedRewrite] = []
    seen_sql = {original_pretty}
    for rw in generate_rewrites(stmt, catalog):
        suggested_sql = rw.new_stmt.sql(dialect="mysql", pretty=True)
        if suggested_sql in seen_sql:
            continue
        seen_sql.add(suggested_sql)
        check, plan = _validate_suggestion(session, db, suggested_sql)
        code = "+".join(rw.rule_codes)
        if not check.mysql_accepts:
            discarded.append(DiscardedRewrite(rule_code=code, reason="; ".join(check.problems) or "validation failed"))
            continue
        comparison = compare_plans(original_digest, plan_digest(plan)) if original_digest and plan else None
        suggestions.append(Suggestion(
            kind="rewrite", rule_code=code, severity=REWRITE_SEVERITY, title=rw.title, explanation=rw.explanation,
            original_sql=original_pretty, suggested_sql=suggested_sql, changes=rw.changes, assumptions=rw.assumptions,
            validation=check, plan_comparison=comparison,
        ))

    advices: list[Advice] = advise(stmt, catalog, original_plan.tables if original_plan else None)
    advices.sort(key=lambda a: SEVERITY_ORDER[a.severity])
    suggestions += [
        Suggestion(kind="advice", rule_code=a.rule_code, severity=a.severity, title=a.title, explanation=a.explanation,
                   original_sql=original_pretty)
        for a in advices
    ]

    query_id = None
    try:
        query_id = recommendation_store.save_query(
            session, db, sql, parsed.normalized_sql, [t.name for t in parsed.tables], parsed.model_dump(),
            {"est_cost": original_digest.est_cost, "est_rows": original_digest.est_rows_examined,
             "used_index": bool(original_digest.indexes_used), "full_scan": bool(original_digest.full_table_scans)}
            if original_digest else None,
        )
        optimization_store.save_rewrites(query_id, suggestions)
    except Exception:
        notes.append("Suggestions could not be saved to the QueryLens history, so equivalence checks and decisions are unavailable for this run.")

    if not suggestions:
        notes.append("No rewrite rule or warning applies to this query.")
    return OptimizationResult(
        query_id=query_id, database=db, original_sql=original_pretty, suggestions=suggestions, discarded=discarded, notes=notes,
    )


# ---------------------------------------------------------------------------------- equivalence check

def _normalize_value(v):
    if v is None:
        return None
    if isinstance(v, bool):
        return ("n", str(int(v)))
    if isinstance(v, (int, Decimal)):
        d = Decimal(v)
        return ("n", format(d.normalize(), "f") if d != 0 else "0")
    if isinstance(v, float):
        return ("n", format(Decimal(repr(round(v, 9))).normalize(), "f") if v != 0 else "0")
    if isinstance(v, (datetime.datetime, datetime.date, datetime.time, datetime.timedelta)):
        return ("t", str(v))
    if isinstance(v, (bytes, bytearray)):
        return ("b", bytes(v).hex())
    return ("s", str(v))


def _normalize_row(row) -> tuple:
    return tuple(_normalize_value(v) for v in row)


def _show(row: tuple) -> str:
    text = ", ".join("NULL" if v is None else str(v[1]) for v in row)
    return text if len(text) <= 160 else text[:157] + "..."


def compare_result_sets(cols_a, rows_a, cols_b, rows_b, has_order_by: bool) -> Equivalence:
    stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    if [c.casefold() for c in cols_a] != [c.casefold() for c in cols_b]:
        return Equivalence(status="MISMATCH", detail=f"The queries return different columns: ({', '.join(cols_a)}) vs ({', '.join(cols_b)}).")
    a = [_normalize_row(r) for r in rows_a]
    b = [_normalize_row(r) for r in rows_b]
    ca, cb = Counter(a), Counter(b)
    if ca != cb:
        only_a = list((ca - cb).elements())[:3]
        only_b = list((cb - ca).elements())[:3]
        detail = f"The results differ: the original returned {len(a):,} rows and the rewrite {len(b):,}."
        if only_a:
            detail += " Only in the original, e.g.: " + " | ".join(_show(r) for r in only_a) + "."
        if only_b:
            detail += " Only in the rewrite, e.g.: " + " | ".join(_show(r) for r in only_b) + "."
        return Equivalence(status="MISMATCH", detail=detail)
    detail = f"Identical results on the data as of {stamp}: {len(a):,} rows, same columns."
    if has_order_by:
        detail += " Row order is identical." if a == b else " Row order differs; this is only expected if the ORDER BY has ties."
    else:
        detail += " Row order was not compared because the query has no ORDER BY."
    detail += " This shows equivalence on the current data only; it is not a proof."
    return Equivalence(status="VERIFIED", detail=detail)


def _fetch(session: TargetSession, db: str, sql: str):
    timeout_s = settings.query_timeout_seconds
    with readonly_connection(session, db, timeout_s, row_cap=EQUIV_MAX_ROWS) as raw:
        try:
            result = raw.exec_driver_sql(sql.strip().rstrip(";"))
            cols = list(result.keys())
            rows = result.fetchmany(EQUIV_MAX_ROWS + 1)
        except DBAPIError as exc:
            raise translate_db_error(exc, timeout_s) from None
    return cols, rows[:EQUIV_MAX_ROWS], len(rows) > EQUIV_MAX_ROWS


def _inconclusive_detail(label: str, exc: QueryFailed) -> str:
    """Say which query stopped, that nothing was compared, and that the time limit is deliberately not raised."""
    which = "original query" if label == "original" else "suggested rewrite"
    detail = f"The {which} could not finish, so the two results were not compared. {exc}"
    if label == "original":
        detail += " The suggested rewrite was not run."
    detail += (
        " Nothing was approved or marked as verified, and your original query is unchanged. QueryLens will not raise the time limit for this check: "
        "try the same query with a stricter filter so it finishes within the limit, and check that version."
    )
    return detail


def verify_rewrite(session: TargetSession, optimization_id: int, confirm: bool) -> Equivalence:
    row = optimization_store.load_rewrite(optimization_id)
    if not confirm:
        raise ConfirmationRequired(
            "Checking equivalence runs BOTH queries against your database (read-only, time-limited, at most "
            f"{EQUIV_MAX_ROWS:,} rows each) and compares the results."
        )
    db = check_database(session, row["database_name"])
    for label, sql in (("original", row["original_sql"]), ("suggested", row["suggested_sql"])):
        _, validation = validate_sql(sql)
        if not validation.executable:
            raise QueryRejected([f"The {label} query is not a read-only SELECT: " + " ".join(validation.problems)])
    fetched = []
    for label, sql in (("original", row["original_sql"]), ("suggested", row["suggested_sql"])):
        try:
            fetched.append(_fetch(session, db, sql))
        except QueryFailed as exc:
            return Equivalence(status="INCONCLUSIVE", detail=_inconclusive_detail(label, exc))
    (cols_a, rows_a, trunc_a), (cols_b, rows_b, trunc_b) = fetched
    if trunc_a or trunc_b:
        return Equivalence(
            status="INCONCLUSIVE",
            detail=f"A result has more than {EQUIV_MAX_ROWS:,} rows, so a full comparison was not possible. Add a LIMIT or a stricter filter and try again.",
        )
    stmt = parse_sql(row["original_sql"]).statements[0]
    first = stmt if hasattr(stmt, "args") and "order" in stmt.args else None
    has_order = bool(first is not None and first.args.get("order"))
    result = compare_result_sets(cols_a, rows_a, cols_b, rows_b, has_order)
    optimization_store.save_equivalence(optimization_id, result)
    return result
