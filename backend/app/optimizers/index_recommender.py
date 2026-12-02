"""Rule-based index recommendation. No AI: every decision below is an explicit rule.

Inputs per table: what the query asks of its columns (index_candidates.Need), the table's real
metadata and existing indexes, measured statistics (index_stats.TableStats), and the optional
EXPLAIN plan. Output: a Recommendation with evidence, or a SkippedCandidate saying why not.

Rules in short
  * Skip tiny tables (a scan is cheap) and filters that match more than 20% of the table
    (random index lookups would cost more than scanning).
  * Key column order: equality columns first (most selective first), then at most one range
    column. If there is no range column, GROUP BY columns, or ORDER BY columns when the query has
    a LIMIT, are appended so the index can also avoid the sort or temporary table.
  * Join-key indexes only for tables the plan scans repeatedly (inner side of a join).
  * Never recommend an index that already exists or whose columns are a leading prefix of one.
"""
import hashlib
import math
import re
from dataclasses import dataclass, field
from typing import Callable

import sqlglot
from sqlglot import exp

from app.optimizers.index_candidates import MAX_KEY_COLUMNS, Need
from app.optimizers.index_stats import TableStats, q
from app.schemas.plan import TableAccess
from app.schemas.recommendation import (
    Benefit, Evidence, IndexColumn, Reason, Recommendation, SkippedCandidate,
)

MIN_TABLE_ROWS = 1_000
MAX_MATCH_FRACTION = 0.20
HIGH_FRACTION = 0.01
MEDIUM_FRACTION = 0.10
MANY_INDEXES = 5
MAX_INDEX_NAME = 64


@dataclass
class ColumnMeta:
    name: str
    data_type: str
    collation: str | None = None


@dataclass
class IndexMeta:
    name: str
    columns: list[str]
    unique: bool = False
    cardinality: int | None = None


@dataclass
class TableMeta:
    name: str
    columns: list[ColumnMeta]
    indexes: list[IndexMeta]
    estimated_rows: int | None = None


@dataclass
class PlanContext:
    tables: list[TableAccess] = field(default_factory=list)
    uses_filesort: bool = False
    uses_temporary_table: bool = False


@dataclass
class Outcome:
    recommendation: Recommendation | None = None
    skipped: SkippedCandidate | None = None


def _n(v) -> str:
    return f"{v:,.0f}"


def _pct(f: float) -> str:
    return f"{f * 100:.1f}%" if f >= 0.001 else "<0.1%"


def human_bytes(n: float) -> str:
    for unit in ("bytes", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:,.0f} {unit}" if unit == "bytes" else f"{n:,.1f} {unit}"
        n /= 1024
    return f"{n:,.1f} GB"


# ---------------------------------------------------------------------------- sizes

def _type_bytes(data_type: str, avg_length: float | None) -> float:
    t = data_type.lower()
    m = re.match(r"(\w+)(?:\((\d+)(?:,(\d+))?\))?", t)
    base, a, b = (m.group(1), m.group(2), m.group(3)) if m else (t, None, None)
    fixed = {"tinyint": 1, "smallint": 2, "mediumint": 3, "int": 4, "integer": 4, "bigint": 8, "float": 4, "double": 8,
             "date": 3, "datetime": 5, "timestamp": 4, "time": 3, "year": 1}
    if base in fixed:
        return fixed[base]
    if base == "decimal":
        digits = int(a or 10)
        extra = [0, 1, 1, 2, 2, 3, 3, 4, 4]
        return (digits // 9) * 4 + extra[digits % 9]
    if base in ("char", "varchar"):
        length = avg_length if avg_length is not None else (int(a or 20) / 2)
        return length + (1 if base == "varchar" else 0) + 1
    return 8


def estimate_index_bytes(meta: TableMeta, key: list[str], rows: int, avg_length: dict[str, float]) -> int:
    types = {c.name.lower(): c.data_type for c in meta.columns}
    pk = next((i.columns for i in meta.indexes if i.name == "PRIMARY"), [])
    entry = sum(_type_bytes(types.get(c.lower(), ""), avg_length.get(c)) for c in key)
    entry += sum(_type_bytes(types.get(c.lower(), ""), avg_length.get(c)) for c in pk)  # InnoDB appends the primary key
    entry += 10  # record header / pointers
    return int(rows * entry * 1.2)  # ~20% page fill overhead


# ---------------------------------------------------------------------------- naming and SQL

def make_index_name(table: str, key: list[str], taken: set[str]) -> str:
    base = "idx_" + re.sub(r"[^0-9A-Za-z_]", "_", table + "_" + "_".join(key))
    if len(base) > MAX_INDEX_NAME:
        digest = hashlib.sha1(base.encode()).hexdigest()[:6]
        base = f"{base[:MAX_INDEX_NAME - 7]}_{digest}"
    name, i = base, 2
    while name.lower() in taken:
        suffix = f"_{i}"
        name = base[: MAX_INDEX_NAME - len(suffix)] + suffix
        i += 1
    return name


def build_create_sql(name: str, table: str, columns: list[IndexColumn]) -> str:
    cols = ", ".join(q(c.name) + (" DESC" if c.direction == "DESC" else "") for c in columns)
    return f"CREATE INDEX {q(name)} ON {q(table)} ({cols})"


def create_sql_is_valid(sql: str, table: str, columns: list[IndexColumn]) -> bool:
    """Parse the statement we are about to show and check it really is CREATE INDEX on the intended columns."""
    try:
        stmt = sqlglot.parse_one(sql, read="mysql")
    except Exception:
        return False
    if not isinstance(stmt, exp.Create) or str(stmt.args.get("kind")).upper() != "INDEX":
        return False
    target = stmt.this.args.get("table")
    parsed_cols = [p.sql(dialect="mysql").replace("`", "") for p in stmt.this.args["params"].args.get("columns", [])]
    wanted = [c.name + (" DESC" if c.direction == "DESC" else "") for c in columns]
    return target is not None and target.name == table and parsed_cols == wanted


# ---------------------------------------------------------------------------- plan helpers

def _plan_rows(plan: PlanContext | None, need: Need) -> list[TableAccess]:
    if not plan:
        return []
    names = {need.alias.casefold(), need.table.casefold()}
    return [t for t in plan.tables if t.table.casefold() in names]


def _join_eligible(need: Need, plan: PlanContext | None) -> tuple[bool, str]:
    if plan is None:
        return True, ""
    rows = _plan_rows(plan, need)
    if not rows:
        return True, ""
    t = rows[0]
    scanned = t.access_type in ("ALL", "index")
    repeated = (t.est_loops or 1) > 1 or bool(t.join_buffer)
    if scanned and repeated:
        return True, ""
    how = f"through index {t.key}" if t.key else "once as the first table"
    return False, f"The execution plan reads {need.table} {how}, so an index on its join column would not be used by this plan."


def _plan_note(need: Need, plan: PlanContext | None) -> str | None:
    rows = _plan_rows(plan, need)
    if not rows:
        return None
    t = rows[0]
    if t.access_type == "ALL":
        base = f"The execution plan currently reads every row of {need.table} (about {_n(t.est_rows_examined_per_scan or 0)} rows)"
        if (t.est_loops or 1) > 1:
            base += f", repeated for about {_n(t.est_loops)} outer rows"
        if t.join_buffer:
            base += f", using a join buffer ({t.join_buffer})"
        return base + "."
    if t.access_type == "index":
        return f"The execution plan currently scans the whole index {t.key} of {need.table}."
    if t.key:
        return f"The execution plan currently uses index {t.key} (access type {t.access_type}) on {need.table}."
    return None


# ---------------------------------------------------------------------------- core

def _unique(items):
    return list(dict.fromkeys(items))


def _covering_index(meta: TableMeta, key: list[str], equality_only: bool) -> IndexMeta | None:
    kl = [c.lower() for c in key]
    for idx in meta.indexes:
        il = [c.lower() for c in idx.columns]
        if il[: len(kl)] == kl:
            return idx
        # For equality-only access the column order inside the index does not matter.
        if equality_only and len(il) >= len(kl) and set(il[: len(kl)]) == set(kl):
            return idx
    return None


def recommend_for_need(
    need: Need,
    meta: TableMeta,
    stats: TableStats,
    plan: PlanContext | None,
    composite_distinct: Callable[[tuple[str, ...]], int | None],
) -> Outcome:
    def skip(code: str, reason: str, cols: list[str] | None = None) -> Outcome:
        return Outcome(skipped=SkippedCandidate(table=need.table, columns=cols or [], code=code, reason=reason))

    rows = stats.rows if stats.rows is not None else meta.estimated_rows
    if rows is None:
        return skip("UNKNOWN_SIZE", f"The size of {need.table} could not be determined.")

    def distinct_of(col: str) -> int | None:
        if col in stats.distinct:
            return stats.distinct[col]
        for idx in meta.indexes:  # index statistics: cardinality of a leading column is its distinct count
            if idx.columns and idx.columns[0].lower() == col.lower() and idx.cardinality:
                return idx.cardinality
        return None

    # ---- which columns, in which order
    join_ok, join_reason = _join_eligible(need, plan)
    join_cols = [j.column for j in need.join] if join_ok else []
    eq_cols = _unique(join_cols + need.eq)
    eq_cols.sort(key=lambda c: -(distinct_of(c) or -1))
    range_col = None
    ranges = [c for c in need.range if c not in eq_cols]
    if ranges:
        range_col = max(ranges, key=lambda c: distinct_of(c) or -1)

    key: list[str] = eq_cols + ([range_col] if range_col else [])
    roles: dict[str, str] = {}
    for c in eq_cols:
        roles[c] = "join key" if any(j.column == c for j in need.join) and c in join_cols else \
            ("equality filter" if c not in need.correlated else "equality with an outer-query value")
    if range_col:
        roles[range_col] = "range filter"
    directions: dict[str, str] = {}
    notes: list[str] = []
    ordering_used = grouping_used = False

    if not range_col:
        if need.group:
            for c in need.group:
                if c not in key:
                    key.append(c)
                    roles[c] = "group by"
            grouping_used = True
        elif need.order and need.has_limit:
            dirs = {d for _, d in need.order}
            for c, desc in need.order:
                if c not in key:
                    key.append(c)
                    roles[c] = "order by"
                    if len(dirs) > 1 and desc:
                        directions[c] = "DESC"
            ordering_used = True
    if need.order and not need.has_limit and not (eq_cols or range_col):
        return skip("ORDER_WITHOUT_LIMIT", "An index on the ORDER BY columns is not recommended: without a LIMIT MySQL must read every "
                    "row anyway, and reading a whole table in index order is usually slower than sorting it.", [c for c, _ in need.order])
    if not key:
        if need.blocked:
            return skip("NON_SARGABLE", " ".join(need.blocked))
        if need.join and not join_ok:
            return skip("JOIN_NOT_REPEATED", join_reason, [j.column for j in need.join])
        return skip("NOTHING_TO_INDEX", "No filter, join, GROUP BY or ORDER BY column of this table could use an index.")

    if len(key) > MAX_KEY_COLUMNS:
        key = key[:MAX_KEY_COLUMNS]
        notes.append(f"The index was limited to {MAX_KEY_COLUMNS} columns.")

    # ---- group/order-only index must have a real reason
    filter_cols = [c for c in key if roles[c] in ("equality filter", "range filter", "join key", "equality with an outer-query value")]
    if not filter_cols and grouping_used and plan is not None and not (plan.uses_temporary_table or plan.uses_filesort):
        return skip("GROUP_NO_PROBLEM", "The execution plan shows no temporary table or sort for this GROUP BY, so an index would add cost without a benefit.", key)

    # ---- size
    if rows < MIN_TABLE_ROWS:
        return skip("SMALL_TABLE", f"{need.table} has only about {_n(rows)} rows. Reading all of them is cheap, so an index would add write cost for almost no benefit.", key)

    # ---- existing index?
    equality_only = not range_col and not ordering_used and not grouping_used
    existing = _covering_index(meta, key, equality_only)
    if existing:
        why = f"Index {existing.name} on ({', '.join(existing.columns)}) already starts with ({', '.join(key)}), so it can already serve this query."
        t_rows = _plan_rows(plan, need)
        if t_rows and t_rows[0].access_type == "ALL" and existing.name in (t_rows[0].possible_keys or []):
            why += " The optimizer still chose a full scan, usually because the filter is not selective enough or statistics are stale (try ANALYZE TABLE)."
        return skip("ALREADY_INDEXED", why, key)

    # ---- selectivity
    per_lookup = bool(need.correlated or (join_cols and any(c in join_cols for c in eq_cols)))
    fraction: float | None = None
    rows_after: int | None = None
    basis = "selectivity could not be measured"
    composite_n: int | None = None
    prefix = tuple(eq_cols + ([range_col] if range_col else []))[:MAX_KEY_COLUMNS]
    if filter_cols:
        if not per_lookup and stats.matched_rows is not None and need.local_predicates:
            fraction = stats.matched_rows / rows if rows else None
            rows_after = stats.matched_rows
            basis = f"measured: this query's own filters match {_n(stats.matched_rows)} of {_n(rows)} rows"
        else:
            eq_prefix = tuple(eq_cols)
            n_distinct = None
            if len(eq_prefix) == 1:
                n_distinct = distinct_of(eq_prefix[0])
            elif len(eq_prefix) > 1:
                n_distinct = composite_distinct(eq_prefix)
                composite_n = n_distinct
            if n_distinct:
                fraction = 1 / n_distinct
                rows_after = max(1, round(rows / n_distinct))
                basis = f"measured: {_n(n_distinct)} distinct value(s) of ({', '.join(eq_prefix)}), about {_n(rows_after)} rows per value"
        if len(prefix) > 1 and composite_n is None:
            composite_n = composite_distinct(prefix)
        if fraction is not None and fraction > MAX_MATCH_FRACTION:
            return skip(
                "LOW_SELECTIVITY",
                f"{basis}. That is about {_pct(fraction)} of the table: MySQL would read most rows anyway, and random index lookups cost more than a scan, so an index would rarely be used.",
                key,
            )

    # ---- build the recommendation
    columns = [IndexColumn(name=c, direction=directions.get(c, "ASC")) for c in key]
    name = make_index_name(need.table, key, {i.name.lower() for i in meta.indexes})
    create_sql = build_create_sql(name, need.table, columns)
    if not create_sql_is_valid(create_sql, need.table, columns):
        return skip("INVALID_SQL", "A valid CREATE INDEX statement could not be generated for this candidate.", key)

    if fraction is None:
        level = "low"
    elif fraction <= HIGH_FRACTION:
        level = "high"
    elif fraction <= MEDIUM_FRACTION:
        level = "medium"
    else:
        level = "low"
    if not filter_cols:
        level = "low"

    rows_before = rows
    if filter_cols and rows_after is not None:
        reduction = (1 - rows_after / rows_before) * 100 if rows_before else 0
        summary = (f"Rows examined could drop from about {_n(rows_before)} to about {_n(rows_after)} "
                   f"({reduction:.1f}% fewer){' per lookup' if per_lookup else ''}. This is an estimate; the real effect is measured by the Index Impact Simulator.")
    elif filter_cols:
        summary = "An index would let MySQL find matching rows directly instead of scanning, but the size of the saving could not be measured."
    elif grouping_used:
        summary = "May let MySQL group rows in index order instead of building a temporary table or sorting."
    else:
        summary = "May let MySQL return rows in the requested order straight from the index, so the LIMIT can stop early without a sort."
    benefit = Benefit(level=level, summary=summary, rows_before=rows_before if filter_cols else None,
                      rows_after=rows_after, basis=basis)

    storage = estimate_index_bytes(meta, key, rows, stats.avg_length)
    drawbacks = [
        f"Uses roughly {human_bytes(storage)} of extra storage (rough estimate for {_n(rows)} rows).",
        f"Every INSERT and DELETE on {need.table}, and every UPDATE that changes {', '.join(key)}, must also update this index, which adds write overhead.",
    ]
    if len(meta.indexes) >= MANY_INDEXES:
        drawbacks.append(f"{need.table} already has {len(meta.indexes)} indexes; each extra index makes writes slower.")
    if len(key) > 1:
        drawbacks.append(f"A composite index only helps queries that filter on its leftmost columns in order, starting with {key[0]}.")
    if fraction is not None and fraction > MEDIUM_FRACTION:
        drawbacks.append(f"The filter still matches about {_pct(fraction)} of the table, so the optimizer may sometimes prefer a scan.")
    if stats.rows is None:
        drawbacks.append("Statistics could not be measured, so the benefit is uncertain. Verify with the Index Impact Simulator.")
    supersedes = [
        i.name for i in meta.indexes
        if i.name != "PRIMARY" and not i.unique and len(i.columns) < len(key)
        and [c.lower() for c in i.columns] == [c.lower() for c in key[: len(i.columns)]]
    ]
    for s in supersedes:
        drawbacks.append(f"Existing index {s} would become redundant (this one starts with the same columns) and could be dropped after you verify the new index.")

    distinct_values = {c: stats.distinct[c] for c in key if c in stats.distinct}
    evidence = Evidence(
        table_rows=rows,
        distinct_values=distinct_values,
        matched_rows=stats.matched_rows if (need.local_predicates and not per_lookup) else None,
        matched_pct=round(stats.matched_rows / rows * 100, 2) if (stats.matched_rows is not None and rows and need.local_predicates and not per_lookup) else None,
        composite_distinct=composite_n,
        source=stats.source if stats.rows is not None else "estimated from table metadata (not measured)",
    )

    if len(key) == 1:
        rule = {"join key": "INDEX_JOIN", "group by": "INDEX_GROUP", "order by": "INDEX_ORDER"}.get(roles[key[0]], "INDEX_FILTER")
    else:
        rule = "INDEX_COMPOSITE"
    explanation = _explain(need, key, roles, columns, basis, fraction, evidence, notes)
    rec = Recommendation(
        table=need.table, alias=need.alias, kind="single" if len(key) == 1 else "composite", rule_code=rule,
        index_name=name, columns=columns, reasons=[Reason(column=c, role=roles[c]) for c in key],
        create_sql=create_sql, drop_sql=f"DROP INDEX {q(name)} ON {q(need.table)}", explanation=explanation,
        benefit=benefit, drawbacks=drawbacks, storage_bytes_estimate=storage, evidence=evidence,
        plan_note=_plan_note(need, plan), supersedes=supersedes,
    )
    return Outcome(recommendation=rec)


def _explain(need: Need, key: list[str], roles: dict[str, str], columns, basis: str, fraction, evidence: Evidence, notes: list[str]) -> str:
    def cols_with(role: str) -> str:
        return ", ".join(f"`{c}`" for c in key if roles[c] == role)

    parts = []
    if cols_with("equality filter"):
        parts.append(f"filters {need.table} with equality on {cols_with('equality filter')}")
    if cols_with("equality with an outer-query value"):
        parts.append(f"looks up {need.table} by {cols_with('equality with an outer-query value')} using a value from the outer query")
    if cols_with("join key"):
        others = ", ".join(sorted({f"{j.other_table}.{j.other_column}" for j in need.join if j.column in key}))
        parts.append(f"joins {need.table} to {others} on {cols_with('join key')}")
    if cols_with("range filter"):
        parts.append(f"applies a range condition to {cols_with('range filter')}")
    if cols_with("group by"):
        parts.append(f"groups by {cols_with('group by')}")
    if cols_with("order by"):
        parts.append(f"sorts by {cols_with('order by')} with a LIMIT")
    text = "The query " + ", ".join(parts[:-1]) + (" and " if len(parts) > 1 else "") + parts[-1] + "."
    text += f" If the table is large and the column is selective, an appropriate index may reduce the number of rows examined. Here, {basis}"
    text += f" (about {_pct(fraction)} of the table)." if fraction is not None else "."
    if len(key) > 1:
        text += (" The columns are ordered with equality columns first (most selective first), then the range column, because "
                 "MySQL can only use a range after every earlier index column has been matched exactly.")
        if any(roles[c] in ("group by", "order by") for c in key):
            text += " The trailing columns also let MySQL avoid a separate sort or temporary table."
    if need.blocked:
        text += " Note: " + " ".join(need.blocked)
    if notes:
        text += " " + " ".join(notes)
    return text
