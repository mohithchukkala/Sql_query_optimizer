"""Orchestrates an index analysis: validate, read metadata, measure statistics, apply the rules, save."""
from sqlglot import exp

from app.analyzers.sql_parser import extract
from app.analyzers.validator import validate_sql
from app.database.session_store import TargetSession
from app.optimizers import index_stats
from app.optimizers.index_candidates import SchemaNames, analyze_scopes
from app.optimizers.index_recommender import (
    ColumnMeta, IndexMeta, PlanContext, TableMeta, recommend_for_need,
)
from app.schemas.recommendation import Recommendation, RecommendationResult, SkippedCandidate
from app.services import plan_service, recommendation_store, schema_service
from app.services.query_executor import QueryRejected, check_database

LEVEL_ORDER = {"high": 0, "medium": 1, "low": 2}
STRING_TYPES = ("char", "varchar", "text", "tinytext", "mediumtext", "longtext")


def _load_meta(session: TargetSession, db: str, stmt: exp.Expression) -> tuple[dict[str, TableMeta], list[str]]:
    metas: dict[str, TableMeta] = {}
    notes: list[str] = []
    seen: set[str] = set()
    ctes = {c.alias.casefold() for c in stmt.find_all(exp.CTE) if c.alias}
    for t in stmt.find_all(exp.Table):
        if not t.name or t.name.casefold() in seen or (t.name.casefold() in ctes and not t.db):
            continue
        seen.add(t.name.casefold())
        if t.db and t.db.casefold() != db.casefold():
            notes.append(f"Table {t.db}.{t.name} is in another database and was not analyzed.")
            continue
        detail = schema_service.table_detail(session, db, t.name)
        if detail is None:
            notes.append(f"Table {t.name} was not found in {db}.")
            continue
        metas[detail.name] = TableMeta(
            name=detail.name,
            columns=[ColumnMeta(c.name, c.data_type, c.collation) for c in detail.columns],
            indexes=[IndexMeta(i.name, i.columns, i.unique, i.cardinality) for i in detail.indexes],
            estimated_rows=detail.estimated_rows,
        )
    return metas, notes


def analyze_for_indexes(session: TargetSession, sql: str, database: str | None) -> RecommendationResult:
    outcome, validation = validate_sql(sql)
    if not validation.executable:
        raise QueryRejected(validation.problems)
    db = check_database(session, database)
    stmt = outcome.statements[0]
    parsed = extract(stmt)

    metas, notes = _load_meta(session, db, stmt)
    names = SchemaNames({m.name: [c.name for c in m.columns] for m in metas.values()})
    needs = analyze_scopes(stmt, names)

    plan_ctx: PlanContext | None = None
    plan_summary: dict | None = None
    try:
        plan = plan_service.explain_estimate(session, sql, db)
        plan_ctx = PlanContext(plan.tables, plan.summary.uses_filesort, plan.summary.uses_temporary_table)
        plan_summary = {
            "est_cost": plan.estimated.query_cost, "est_rows": plan.estimated.rows_examined,
            "used_index": plan.summary.uses_index, "full_scan": bool(plan.summary.full_table_scans),
        }
    except Exception:
        notes.append("The execution plan could not be read, so join and sort decisions used the query text only.")

    recs: list[Recommendation] = []
    skipped: list[SkippedCandidate] = []
    stats_notes: list[str] = []
    seen_keys: set[tuple[str, tuple[str, ...]]] = set()
    stats_cache: dict[tuple[str, str, int], index_stats.TableStats] = {}

    for need in needs:
        meta = metas[need.table]
        string_cols = {c.name for c in meta.columns if c.data_type.lower().startswith(STRING_TYPES)}
        cache_key = (need.table, need.alias, need.scope)
        stats = stats_cache.get(cache_key) or index_stats.gather_table_stats(session, db, need, meta.estimated_rows, string_cols)
        stats_cache[cache_key] = stats
        if stats.note:
            stats_notes.append(stats.note)
        composites: dict[tuple[str, ...], int | None] = {}

        def composite_distinct(cols: tuple[str, ...], _need=need) -> int | None:
            if cols not in composites:
                composites.update(index_stats.gather_composite_distinct(session, db, _need.table, [cols]))
                composites.setdefault(cols, None)
            return composites[cols]

        result = recommend_for_need(need, meta, stats, plan_ctx, composite_distinct)
        if result.skipped:
            skipped.append(result.skipped)
            continue
        rec = result.recommendation
        ident = (rec.table, tuple(c.name.lower() for c in rec.columns))
        if ident in seen_keys:
            continue
        seen_keys.add(ident)
        recs.append(rec)
        for blocked in need.blocked:
            if not any(s.reason == blocked for s in skipped):
                skipped.append(SkippedCandidate(table=need.table, columns=[], code="NON_SARGABLE", reason=blocked))

    for need in needs:  # conditions that could not use any index, even when another candidate was recommended
        for blocked in need.blocked:
            if not any(s.reason == blocked for s in skipped):
                skipped.append(SkippedCandidate(table=need.table, columns=[], code="NON_SARGABLE", reason=blocked))
        for note in need.notes:
            if note not in notes:
                notes.append(note)

    recs.sort(key=lambda r: LEVEL_ORDER[r.benefit.level])

    query_id = None
    try:
        query_id = recommendation_store.save_query(
            session, db, sql, parsed.normalized_sql, [t.name for t in parsed.tables],
            parsed.model_dump(), plan_summary,
        )
        recommendation_store.save_recommendations(query_id, sql, recs)
    except Exception:
        notes.append("Recommendations could not be saved to the QueryLens history, so approve/reject is unavailable for this run.")

    if not recs and not skipped:
        notes.append("No filter, join, GROUP BY or ORDER BY column was found that an index could help.")
    return RecommendationResult(
        query_id=query_id, database=db, recommendations=recs, skipped=skipped, notes=notes,
        plan_used=plan_ctx is not None,
        stats_note=" ".join(dict.fromkeys(stats_notes)) or
        "Statistics were measured with read-only COUNT queries on the current data (one scan per table).",
    )
