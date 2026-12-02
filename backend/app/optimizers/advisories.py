"""Findings that deserve a warning but have no safe automatic rewrite.

Each advisory explains the problem and what the user can do. None of them changes the query.
"""
import re
from dataclasses import dataclass

from sqlglot import exp

from app.analyzers.sql_parser import _functions_on_columns
from app.optimizers.index_candidates import _Scope
from app.optimizers.rewrite_rules import Catalog, _base_type, _selects
from app.schemas.plan import TableAccess

LARGE_OFFSET = 10_000
LARGE_SCAN_ROWS = 10_000

STRING_TYPES = ("char", "varchar", "text", "tinytext", "mediumtext", "longtext", "enum")
NUMBER_TYPES = ("tinyint", "smallint", "mediumint", "int", "integer", "bigint", "decimal", "numeric", "float", "double")
DATE_TYPES = ("date", "datetime", "timestamp", "time", "year")


@dataclass
class Advice:
    rule_code: str
    severity: str  # high | medium | low
    title: str
    explanation: str


def _family(base: str) -> str | None:
    if base in STRING_TYPES:
        return "text"
    if base in NUMBER_TYPES:
        return "number"
    if base in DATE_TYPES:
        return "date"
    return None


def advise(stmt: exp.Expression, catalog: Catalog, plan_tables: list[TableAccess] | None) -> list[Advice]:
    out: list[Advice] = []

    # Leading-wildcard LIKE
    for like in stmt.find_all(exp.Like):
        pat = like.expression
        if isinstance(like.this, exp.Column) and isinstance(pat, exp.Literal) and pat.is_string and pat.name.startswith(("%", "_")):
            out.append(Advice(
                "ADVICE_LEADING_WILDCARD", "medium", f"LIKE '{pat.name}' starts with a wildcard",
                f"`{like.sql(dialect='mysql')}` cannot use a normal B-tree index because the start of the value is unknown, so every row is checked. "
                "If you search by suffix or by word, consider a FULLTEXT index (MATCH ... AGAINST), a reversed copy of the column for suffix "
                "searches, or a prefix pattern ('abc%') if the search allows it."))

    # NOT IN (subquery)
    for n in stmt.find_all(exp.Not):
        if isinstance(n.this, exp.In) and n.this.args.get("query") is not None:
            out.append(Advice(
                "ADVICE_NOT_IN_SUBQUERY", "medium", "NOT IN with a subquery",
                f"`{n.sql(dialect='mysql')}` returns no rows at all if the subquery produces even one NULL, and it is often slower than the "
                "alternatives. NOT EXISTS (or a LEFT JOIN ... IS NULL) gives the usual intended result and is easier to optimize. "
                "QueryLens does not rewrite this automatically because the two forms differ when NULLs are present."))

    # UNION that removes duplicates
    for u in stmt.find_all(exp.Union):
        if u.args.get("distinct"):
            out.append(Advice(
                "ADVICE_UNION_DISTINCT", "low", "UNION removes duplicates",
                "UNION sorts or hashes the combined rows to remove duplicates. If the branches can never return the same row, "
                "UNION ALL skips that work. It is not changed automatically because that depends on your data."))
            break

    # Large OFFSET
    for select in _selects(stmt):
        offset = select.args.get("offset")
        limit = select.args.get("limit")
        node = offset or (limit.args.get("offset") if limit is not None else None)
        value = None
        if node is not None:
            raw = node.expression if getattr(node, "expression", None) is not None else node.this
            try:
                value = int(raw.sql())
            except (TypeError, ValueError, AttributeError):
                value = None
        if value is not None and value >= LARGE_OFFSET:
            out.append(Advice(
                "ADVICE_LARGE_OFFSET", "medium", f"Large OFFSET ({value:,})",
                "MySQL must read and discard every skipped row before returning the page, so deep pages get slower and slower. "
                "Keyset pagination (WHERE id > last_seen_id ORDER BY id LIMIT n) jumps straight to the page using an index."))
            break

    # Joins
    for select in _selects(stmt):
        scope = _Scope(select, 0, catalog.names)
        real = [a for a, t in scope.aliases.items() if t]
        if len(real) >= 2:
            joined: set[str] = set()
            # find equality links between two different tables anywhere in WHERE / ON
            conds = [j.args.get("on") for j in select.args.get("joins", []) if j.args.get("on") is not None]
            if select.args.get("where") is not None:
                conds.append(select.args["where"].this)
            for c in conds:
                for eq in c.find_all(exp.EQ):
                    if isinstance(eq.left, exp.Column) and isinstance(eq.right, exp.Column):
                        a, b = scope.resolve(eq.left), scope.resolve(eq.right)
                        if isinstance(a, tuple) and isinstance(b, tuple) and a[0] != b[0]:
                            joined |= {a[0], b[0]}
            for join in select.args.get("joins", []):
                for using in join.args.get("using") or []:
                    joined |= set(real)
            unlinked = [a for a in real if a not in joined]
            if unlinked:
                out.append(Advice(
                    "ADVICE_CARTESIAN_JOIN", "high", f"No join condition for {', '.join(unlinked)}",
                    f"{', '.join(unlinked)} is not connected to the other tables by an equality condition, so MySQL pairs every row of one "
                    "with every row of the other (a cross product). With large tables that produces an enormous intermediate result. "
                    "Add the missing ON / WHERE condition if this is not intended."))

        for join in select.args.get("joins", []):
            on = join.args.get("on")
            if on is None:
                continue
            funcs = _functions_on_columns(on)
            if funcs:
                out.append(Advice(
                    "ADVICE_JOIN_EXPRESSION", "medium", f"{', '.join(f + '()' for f in funcs)} used in a join condition",
                    f"`{on.sql(dialect='mysql')}` applies a function to a join column, so an index on that column cannot be used to match rows. "
                    "Store the value in a form that can be compared directly (for example a separate indexed column) or compare the bare columns."))
            for eq in on.find_all(exp.EQ):
                if isinstance(eq.left, exp.Column) and isinstance(eq.right, exp.Column):
                    a, b = scope.resolve(eq.left), scope.resolve(eq.right)
                    if isinstance(a, tuple) and isinstance(b, tuple):
                        ma = catalog.column(scope.aliases[a[0]], a[1]) if scope.aliases.get(a[0]) else None
                        mb = catalog.column(scope.aliases[b[0]], b[1]) if scope.aliases.get(b[0]) else None
                        if ma and mb:
                            fa, fb = _family(_base_type(ma)), _family(_base_type(mb))
                            if fa and fb and fa != fb:
                                out.append(Advice(
                                    "ADVICE_JOIN_TYPE_MISMATCH", "high", "Join columns have different types",
                                    f"`{eq.sql(dialect='mysql')}` compares {ma.data_type} with {mb.data_type}. MySQL converts one side for every row, "
                                    "which usually prevents it from using the index on that column. Make both columns the same type."))

    # Pointers to the index recommendations, based on the real plan
    for t in plan_tables or []:
        if t.derived:
            continue
        total = (t.est_rows_examined_per_scan or 0) * (t.est_loops or 1)
        if t.join_buffer:
            out.append(Advice(
                "ADVICE_JOIN_NEEDS_INDEX", "high", f"The join into {t.table} has no usable index",
                f"The plan joins {t.table} with a join buffer ({t.join_buffer}) because no index serves the join column. "
                "See the index recommendations below for a suggested index."))
        elif t.access_type == "ALL" and total >= LARGE_SCAN_ROWS and t.attached_condition:
            out.append(Advice(
                "ADVICE_SCAN_NEEDS_INDEX", "medium", f"Full scan of {t.table} to apply a filter",
                f"The plan reads about {total:,} rows of {t.table} and then filters them. If the filter is selective, an index may help. "
                "See the index recommendations below."))

    seen, unique = set(), []
    for a in out:
        key = (a.rule_code, a.title)
        if key not in seen:
            seen.add(key)
            unique.append(a)
    return unique
