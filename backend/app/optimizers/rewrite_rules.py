"""Rule-based SQL rewrites. No AI: each rule is an explicit, documented transformation of the syntax tree.

Every rule only fires when the rewrite is equivalent under conditions it checks itself (column types,
collations, literal forms, NULL behaviour). The assumptions are recorded with the suggestion so the user
can see them. A rewrite is never *claimed* equivalent or faster here: the service validates it with
EXPLAIN and the user can ask for an equivalence check on real data.

How rules work: `apply(stmt, catalog, only=None)` mutates `stmt` (a copy) and returns what it changed.
Sites are enumerated in a stable order; `only=i` applies just the i-th site, `only=None` applies all.
"""
import datetime
import re
from dataclasses import dataclass, field
from decimal import Decimal

import sqlglot
from sqlglot import exp

from app.optimizers.index_candidates import SchemaNames, _Scope
from app.optimizers.index_recommender import ColumnMeta, TableMeta
from app.schemas.optimization import Change

DATE_TYPES = ("date", "datetime", "timestamp")
INT_TYPES = ("tinyint", "smallint", "mediumint", "int", "integer", "bigint")
RESERVED = {
    "order", "group", "key", "index", "select", "from", "where", "table", "desc", "asc", "limit", "like", "range",
    "rank", "read", "right", "left", "show", "to", "condition", "column", "default", "describe", "distinct", "float",
    "int", "interval", "join", "match", "option", "primary", "references", "rows", "schema", "set", "status_",
    "usage", "values", "when", "with", "partition", "row", "system", "lead", "lag", "groups", "function", "cume_dist",
}
FLIP = {exp.GT: exp.LT, exp.LT: exp.GT, exp.GTE: exp.LTE, exp.LTE: exp.GTE, exp.EQ: exp.EQ, exp.NEQ: exp.NEQ}
COMPARE = tuple(FLIP)


class Catalog:
    """Real table/column metadata for the tables in the query."""

    def __init__(self, tables: dict[str, TableMeta]):
        self.tables = tables
        self.names = SchemaNames({n: [c.name for c in m.columns] for n, m in tables.items()})

    def column(self, table: str, name: str) -> ColumnMeta | None:
        meta = self.tables.get(table)
        if not meta:
            return None
        return next((c for c in meta.columns if c.name.casefold() == name.casefold()), None)


@dataclass
class Applied:
    rule_code: str
    title: str
    explanation: str
    changes: list[Change]
    assumptions: list[str] = field(default_factory=list)


def _sql(node: exp.Expression) -> str:
    return node.sql(dialect="mysql")


def _conjuncts(select: exp.Select) -> list[exp.Expression]:
    where = select.args.get("where")
    if where is None:
        return []

    def flat(n):
        if isinstance(n, exp.And):
            return flat(n.left) + flat(n.right)
        if isinstance(n, exp.Paren) and isinstance(n.this, exp.And):
            return flat(n.this)
        return [n]

    return flat(where.this)


def _selects(stmt: exp.Expression) -> list[exp.Select]:
    return list(stmt.find_all(exp.Select))


def _column_meta(scope: _Scope, catalog: Catalog, col: exp.Column) -> ColumnMeta | None:
    resolved = scope.resolve(col)
    if not isinstance(resolved, tuple):
        return None
    table = scope.aliases.get(resolved[0])
    return catalog.column(table, resolved[1]) if table else None


def _base_type(meta: ColumnMeta) -> str:
    return re.match(r"[a-z]+", meta.data_type.lower()).group(0) if meta.data_type else ""


def _is_date(meta: ColumnMeta | None) -> bool:
    return meta is not None and _base_type(meta) in DATE_TYPES


def _is_exact_numeric(meta: ColumnMeta | None) -> bool:
    return meta is not None and _base_type(meta) in INT_TYPES + ("decimal", "numeric")


def _int_literal(node: exp.Expression) -> int | None:
    if isinstance(node, exp.Literal) and not node.is_string and re.fullmatch(r"\d+", node.name):
        return int(node.name)
    return None


def _num_literal(node: exp.Expression) -> Decimal | None:
    if isinstance(node, exp.Literal) and not node.is_string:
        try:
            return Decimal(node.name)
        except Exception:
            return None
    if isinstance(node, exp.Neg) and isinstance(node.this, exp.Literal) and not node.this.is_string:
        try:
            return -Decimal(node.this.name)
        except Exception:
            return None
    return None


def _fmt_decimal(d: Decimal) -> str:
    text = format(d, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def _normalise(leaf: exp.Expression):
    """For `<expr> OP <literal>` or `<literal> OP <expr>` return (operator class, expr, literal) with the expr on the left."""
    if not isinstance(leaf, COMPARE):
        return None
    left, right = leaf.left, leaf.right
    if isinstance(right, exp.Literal) or _num_literal(right) is not None:
        return type(leaf), left, right
    if isinstance(left, exp.Literal) or _num_literal(left) is not None:
        return FLIP[type(leaf)], right, left
    return None


def _ident(name: str) -> exp.Identifier:
    needs_quote = name.lower() in RESERVED or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_$]*", name)
    return exp.to_identifier(name, quoted=needs_quote)


def _range(col_sql: str, op, lo: str, hi: str) -> exp.Expression:
    """Condition on a date column equivalent to `<period function>(col) OP <period>` where the period is [lo, hi)."""
    parse = lambda s: sqlglot.parse_one(s, read="mysql")  # noqa: E731
    if op is exp.EQ:
        return exp.and_(parse(f"{col_sql} >= '{lo}'"), parse(f"{col_sql} < '{hi}'"))
    if op is exp.GTE:
        return parse(f"{col_sql} >= '{lo}'")
    if op is exp.GT:
        return parse(f"{col_sql} >= '{hi}'")
    if op is exp.LT:
        return parse(f"{col_sql} < '{lo}'")
    if op is exp.LTE:
        return parse(f"{col_sql} < '{hi}'")
    return exp.Paren(this=exp.or_(parse(f"{col_sql} < '{lo}'"), parse(f"{col_sql} >= '{hi}'")))  # NEQ


# ------------------------------------------------------------------------------------------- SELECT *

def rule_select_star(stmt: exp.Expression, catalog: Catalog, only: int | None = None) -> list[Applied]:
    if not isinstance(stmt, exp.Select):
        return []
    scope = _Scope(stmt, 0, catalog.names)
    if not scope.aliases or any(real is None for real in scope.aliases.values()):
        return []  # a derived table is involved: its columns are unknown here
    if not any(e.is_star for e in stmt.expressions):
        return []
    if only not in (None, 0):
        return []
    single = len(scope.aliases) == 1
    new_exprs: list[exp.Expression] = []
    for e in stmt.expressions:
        if not e.is_star:
            new_exprs.append(e)
            continue
        if isinstance(e, exp.Column):  # t.*
            target = [a for a in scope.aliases if a.casefold() == e.table.casefold()]
            aliases = target
        else:
            aliases = list(scope.aliases)
        if not aliases:
            return []
        for alias in aliases:
            for c in catalog.tables[scope.aliases[alias]].columns:
                col = exp.Column(this=_ident(c.name))
                if not single:
                    col.set("table", exp.to_identifier(alias, quoted=alias.lower() in RESERVED))
                new_exprs.append(col)
    before = ", ".join(_sql(e) for e in stmt.expressions if e.is_star)
    stmt.set("expressions", new_exprs)
    names = [_sql(e) for e in new_exprs]
    return [Applied(
        "REWRITE_SELECT_STAR", "List the columns instead of SELECT *",
        "SELECT * reads and sends every column, including ones the query never uses. This version lists the columns "
        "explicitly, which returns exactly the same result today. Delete the columns you do not need: fewer columns means "
        "less data read and sent, and a narrow list can let MySQL answer from an index alone (a covering index). "
        "It also keeps the result stable if columns are added later.",
        [Change(before=before, after=", ".join(names))],
        ["Returns the same columns in the same order as SELECT * does now."],
    )]


# ----------------------------------------------------------------------------------- function on column

def _year_site(leaf, scope, catalog):
    norm = _normalise(leaf)
    if not norm:
        return None
    op, expr, lit = norm
    year = _int_literal(lit)
    if not isinstance(expr, exp.Year) or year is None or not 1000 <= year <= 9998:
        return None
    inner = expr.this.this if isinstance(expr.this, exp.TsOrDsToDate) else expr.this
    if not isinstance(inner, exp.Column) or not _is_date(_column_meta(scope, catalog, inner)):
        return None
    new = _range(_sql(inner), op, f"{year:04d}-01-01", f"{year + 1:04d}-01-01")
    return new, ["Works because the column is a DATE/DATETIME/TIMESTAMP, so every value in the calendar year falls inside the range."]


def _date_site(leaf, scope, catalog):
    norm = _normalise(leaf)
    if not norm:
        return None
    op, expr, lit = norm
    if not isinstance(expr, exp.TsOrDsToDate) or not isinstance(expr.this, exp.Column):
        return None
    if not (isinstance(lit, exp.Literal) and lit.is_string and re.fullmatch(r"\d{4}-\d{2}-\d{2}", lit.name)):
        return None
    try:
        day = datetime.date.fromisoformat(lit.name)
    except ValueError:
        return None
    col = expr.this
    if not _is_date(_column_meta(scope, catalog, col)):
        return None
    nxt = day + datetime.timedelta(days=1)
    return _range(_sql(col), op, day.isoformat(), nxt.isoformat()), ["Works because the column is a DATE/DATETIME/TIMESTAMP."]


def _arith_site(leaf, scope, catalog):
    norm = _normalise(leaf)
    if not norm:
        return None
    op, expr, lit = norm
    n = _num_literal(lit)
    if n is None or not isinstance(expr, (exp.Add, exp.Sub)):
        return None
    left, right = expr.this, expr.expression
    if isinstance(left, exp.Column) and _num_literal(right) is not None:
        col, k, col_left = left, _num_literal(right), True
    elif isinstance(right, exp.Column) and _num_literal(left) is not None and isinstance(expr, exp.Add):
        col, k, col_left = right, _num_literal(left), True
    else:
        return None
    if not _is_exact_numeric(_column_meta(scope, catalog, col)):
        return None
    new_value = n - k if isinstance(expr, exp.Add) else n + k
    new = sqlglot.parse_one(f"{_sql(col)} {_op_symbol(op)} {_fmt_decimal(new_value)}", read="mysql")
    return new, ["Works because the column is an exact numeric type (INT/DECIMAL), so moving the constant across the comparison is exact."]


def _op_symbol(op) -> str:
    return {exp.EQ: "=", exp.NEQ: "<>", exp.GT: ">", exp.GTE: ">=", exp.LT: "<", exp.LTE: "<="}[op]


def _case_site(leaf, scope, catalog):
    norm = _normalise(leaf)
    if not norm:
        return None
    op, expr, lit = norm
    if op not in (exp.EQ, exp.NEQ) or not isinstance(expr, (exp.Lower, exp.Upper)) or not isinstance(expr.this, exp.Column):
        return None
    if not (isinstance(lit, exp.Literal) and lit.is_string):
        return None
    wanted = lit.name.lower() if isinstance(expr, exp.Lower) else lit.name.upper()
    if lit.name != wanted:
        return None  # e.g. LOWER(x) = 'ABC' can never match; leave it alone
    meta = _column_meta(scope, catalog, expr.this)
    if meta is None or not (meta.collation or "").lower().endswith("_ci"):
        return None
    new = sqlglot.parse_one(f"{_sql(expr.this)} {_op_symbol(op)} {_sql(lit)}", read="mysql")
    return new, [f"Works because the column's collation ({meta.collation}) already compares text case-insensitively."]


_FUNCTION_SITES = [
    ("REWRITE_YEAR", "Compare the date column to a range instead of using YEAR()", _year_site,
     "YEAR(col) must be computed for every row, so MySQL cannot use an index on the column. A range on the bare column "
     "means the same thing and lets an index on the column be used."),
    ("REWRITE_DATE", "Compare the column to a range instead of using DATE()", _date_site,
     "DATE(col) must be computed for every row, so an index on the column cannot be used. A range on the bare column "
     "selects the same rows and lets an index be used."),
    ("REWRITE_ARITHMETIC", "Move the arithmetic away from the column", _arith_site,
     "With arithmetic on the column, MySQL cannot use an index on it. Moving the constant to the other side of the "
     "comparison keeps the meaning and leaves the column bare."),
    ("REWRITE_CASE", "Drop LOWER()/UPPER() around a case-insensitive column", _case_site,
     "Wrapping the column in LOWER()/UPPER() prevents index use, but the column's collation already ignores case, so the "
     "plain comparison returns the same rows."),
]


def _function_rule(code: str, title: str, site_fn, why: str):
    def rule(stmt: exp.Expression, catalog: Catalog, only: int | None = None) -> list[Applied]:
        sites = []
        for select in _selects(stmt):
            scope = _Scope(select, 0, catalog.names)
            for leaf in _conjuncts(select):
                found = site_fn(leaf, scope, catalog)
                if found:
                    sites.append((leaf, found))
        out = []
        for i, (leaf, (new, assumptions)) in enumerate(sites):
            if only is not None and i != only:
                continue
            before = _sql(leaf)
            leaf.replace(new)
            out.append(Applied(code, title, why, [Change(before=before, after=_sql(new))], assumptions))
        return out
    return rule


# ------------------------------------------------------------------------------------------- OR -> IN

def rule_or_to_in(stmt: exp.Expression, catalog: Catalog, only: int | None = None) -> list[Applied]:
    sites = []
    for select in _selects(stmt):
        for leaf in _conjuncts(select):
            core = leaf.this if isinstance(leaf, exp.Paren) else leaf
            if not isinstance(core, exp.Or):
                continue
            parts = []

            def flat(n):
                if isinstance(n, exp.Or):
                    flat(n.left)
                    flat(n.right)
                elif isinstance(n, exp.Paren) and isinstance(n.this, exp.Or):
                    flat(n.this)
                else:
                    parts.append(n)

            flat(core)
            col, values = None, []
            ok = len(parts) >= 2
            for p in parts:
                if not isinstance(p, exp.EQ):
                    ok = False
                    break
                a, b = p.left, p.right
                if isinstance(a, exp.Column) and isinstance(b, exp.Literal):
                    c, v = a, b
                elif isinstance(b, exp.Column) and isinstance(a, exp.Literal):
                    c, v = b, a
                else:
                    ok = False
                    break
                if col is not None and _sql(c).casefold() != _sql(col).casefold():
                    ok = False
                    break
                col = c
                values.append(v)
            if ok and len({v.is_string for v in values}) == 1:
                sites.append((leaf, col, values))
    out = []
    for i, (leaf, col, values) in enumerate(sites):
        if only is not None and i != only:
            continue
        unique, seen = [], set()
        for v in values:
            if _sql(v) not in seen:
                seen.add(_sql(v))
                unique.append(v)
        new = exp.In(this=col.copy(), expressions=[v.copy() for v in unique])
        before = _sql(leaf)
        leaf.replace(new)
        out.append(Applied(
            "REWRITE_OR_TO_IN", "Combine OR conditions on one column into IN (...)",
            "Several `col = value` conditions joined by OR on the same column mean the same as `col IN (...)`. "
            "IN is shorter and lets the optimizer treat all the values as one index lookup instead of a chain of OR branches.",
            [Change(before=before, after=_sql(new))],
            ["All the compared values are literals of the same kind (all numbers or all strings)."],
        ))
    return out


# ------------------------------------------------------------------------------------ HAVING -> WHERE

def _col_key(col: exp.Column) -> str:
    return col.name.casefold()


def rule_having_to_where(stmt: exp.Expression, catalog: Catalog, only: int | None = None) -> list[Applied]:
    sites = []
    for select in _selects(stmt):
        group, having = select.args.get("group"), select.args.get("having")
        if group is None or having is None or group.args.get("rollup") or group.args.get("cube") or group.args.get("grouping_sets"):
            continue
        group_cols = {_col_key(g) for g in group.expressions if isinstance(g, exp.Column)}
        if len(group_cols) != len(group.expressions):
            continue  # grouping by an expression: skip, to stay safe

        def flat(n):
            if isinstance(n, exp.And):
                return flat(n.left) + flat(n.right)
            return [n]

        movable = []
        for c in flat(having.this):
            cols = list(c.find_all(exp.Column))
            if (cols and not c.find(exp.AggFunc) and not c.find(exp.Window) and not c.find(exp.Select)
                    and all(_col_key(x) in group_cols for x in cols)):
                movable.append(c)
        if movable:
            sites.append((select, having, flat(having.this), movable))
    out = []
    for i, (select, having, all_conj, movable) in enumerate(sites):
        if only is not None and i != only:
            continue
        before = "HAVING " + ", ".join(_sql(c) for c in movable)
        remaining = [c for c in all_conj if not any(c is m for m in movable)]
        for m in movable:
            select.where(m.copy(), append=True, copy=False)
        if remaining:
            new_having = remaining[0].copy()
            for r in remaining[1:]:
                new_having = exp.and_(new_having, r.copy())
            select.set("having", exp.Having(this=new_having))
        else:
            select.set("having", None)
        out.append(Applied(
            "REWRITE_HAVING_TO_WHERE", "Filter on grouping columns in WHERE instead of HAVING",
            "HAVING filters after rows have been grouped. A condition that only involves the GROUP BY columns removes the same "
            "groups if applied in WHERE, before grouping, so MySQL groups fewer rows (and can use an index for the filter).",
            [Change(before=before, after="WHERE " + ", ".join(_sql(m) for m in movable))],
            ["The moved conditions use only GROUP BY columns, no aggregates."],
        ))
    return out


# -------------------------------------------------------------------- correlated aggregate -> derived join

AGGS = (exp.Avg, exp.Max, exp.Min, exp.Sum)


def _correlated_sites(stmt: exp.Expression, catalog: Catalog):
    if not isinstance(stmt, exp.Select):
        return []
    outer_scope = _Scope(stmt, 0, catalog.names)
    sites = []
    for leaf in _conjuncts(stmt):
        if not isinstance(leaf, COMPARE):
            continue
        sub_side = next((s for s in (leaf.left, leaf.right) if isinstance(s, exp.Subquery) and isinstance(s.this, exp.Select)), None)
        if sub_side is None:
            continue
        other = leaf.right if sub_side is leaf.left else leaf.left
        if other.find(exp.Select) or other.find(exp.AggFunc):
            continue
        sub = sub_side.this
        if len(sub.expressions) != 1:
            continue
        agg = sub.expressions[0]
        if isinstance(agg, exp.Alias):
            agg = agg.this
        if not isinstance(agg, AGGS) or agg.args.get("distinct"):
            continue
        if any(sub.args.get(k) for k in ("group", "having", "limit", "order", "distinct", "offset", "with_", "with", "joins")):
            continue
        frm = sub.args.get("from_") or sub.args.get("from")
        if frm is None or not isinstance(frm.this, exp.Table) or sub.args.get("where") is None:
            continue
        inner_scope = _Scope(sub, 1, catalog.names)
        if len(inner_scope.aliases) != 1 or not all(inner_scope.aliases.values()):
            continue
        inner_alias = next(iter(inner_scope.aliases))
        if any(not isinstance(inner_scope.resolve(c), tuple) for c in agg.find_all(exp.Column)):
            continue
        corr, local = [], []
        valid = True
        for conj in _flatten(sub.args["where"].this):
            if isinstance(conj, exp.EQ) and isinstance(conj.left, exp.Column) and isinstance(conj.right, exp.Column):
                a, b = conj.left, conj.right
                ra, rb = inner_scope.resolve(a), inner_scope.resolve(b)
                if isinstance(ra, tuple) and rb == "outer" and isinstance(outer_scope.resolve(b), tuple):
                    corr.append((a, b))
                    continue
                if isinstance(rb, tuple) and ra == "outer" and isinstance(outer_scope.resolve(a), tuple):
                    corr.append((b, a))
                    continue
            cols = list(conj.find_all(exp.Column))
            if cols and not conj.find(exp.Select) and all(isinstance(inner_scope.resolve(c), tuple) for c in cols):
                local.append(conj)
                continue
            valid = False
            break
        if valid and corr:
            sites.append((leaf, sub_side, sub, agg, corr, local, outer_scope))
    return sites


def _flatten(n):
    if isinstance(n, exp.And):
        return _flatten(n.left) + _flatten(n.right)
    if isinstance(n, exp.Paren) and isinstance(n.this, exp.And):
        return _flatten(n.this)
    return [n]


def rule_correlated_aggregate(stmt: exp.Expression, catalog: Catalog, only: int | None = None) -> list[Applied]:
    sites = _correlated_sites(stmt, catalog)
    out = []
    taken = 0
    for i, (leaf, sub_side, sub, agg, corr, local, outer_scope) in enumerate(sites):
        if only is not None and i != only:
            continue
        taken += 1
        alias = f"ql_agg{i + 1}"
        key_cols = [f"ql_key{j + 1}" for j in range(len(corr))]
        inner_keys = ", ".join(_sql(c[0]) for c in corr)
        derived_sql = (
            f"SELECT {', '.join(f'{_sql(c[0])} AS {k}' for c, k in zip(corr, key_cols))}, {_sql(agg)} AS ql_val "
            f"FROM {_sql((sub.args.get('from_') or sub.args.get('from')).this)}"
        )
        if local:
            derived_sql += " WHERE " + " AND ".join(_sql(c) for c in local)
        derived_sql += f" GROUP BY {inner_keys}"
        on_sql = " AND ".join(f"{alias}.{k} = {_sql(c[1])}" for c, k in zip(corr, key_cols))
        join_node = sqlglot.parse_one(f"SELECT 1 FROM x JOIN ({derived_sql}) AS {alias} ON {on_sql}", read="mysql").args["joins"][0]

        # Keep the result columns unchanged: a bare * would otherwise pick up the derived table's columns.
        select = leaf.find_ancestor(exp.Select)
        if any(e.is_star and not isinstance(e, exp.Column) for e in select.expressions):
            expanded = []
            for e in select.expressions:
                if e.is_star and not isinstance(e, exp.Column):
                    expanded += [exp.Column(this=exp.Star(), table=exp.to_identifier(a)) for a in outer_scope.aliases]
                else:
                    expanded.append(e)
            select.set("expressions", expanded)

        before = _sql(sub_side)
        sub_side.replace(sqlglot.parse_one(f"{alias}.ql_val", read="mysql"))
        select.set("joins", list(select.args.get("joins") or []) + [join_node])
        out.append(Applied(
            "REWRITE_CORRELATED_SUBQUERY", "Replace the correlated subquery with a join to grouped results",
            "A correlated subquery is re-evaluated for every row of the outer query. Computing the aggregate once per group in a "
            "derived table and joining it to the outer rows does the same comparison with a single pass over the inner table.",
            [Change(before=before, after=f"JOIN ({derived_sql}) AS {alias} ON {on_sql}")],
            [
                "The aggregate is AVG/MAX/MIN/SUM: when no inner rows match, both forms yield NULL, so the comparison is not true and the outer row is dropped either way.",
                "The subquery is correlated only through equality conditions on columns.",
            ],
        ))
    return out


# ------------------------------------------------------------------------------------------- registry

RULES = [
    ("REWRITE_SELECT_STAR", rule_select_star),
    *[(code, _function_rule(code, title, fn, why)) for code, title, fn, why in _FUNCTION_SITES],
    ("REWRITE_OR_TO_IN", rule_or_to_in),
    ("REWRITE_HAVING_TO_WHERE", rule_having_to_where),
    ("REWRITE_CORRELATED_SUBQUERY", rule_correlated_aggregate),
]


@dataclass
class Rewrite:
    rule_codes: list[str]
    title: str
    explanation: str
    new_stmt: exp.Expression
    changes: list[Change]
    assumptions: list[str]


def generate_rewrites(stmt: exp.Expression, catalog: Catalog) -> list[Rewrite]:
    """One rewrite per site (each applied to the original query alone), plus one combined rewrite if there are several."""
    rewrites: list[Rewrite] = []
    for code, rule in RULES:
        count = len(rule(stmt.copy(), catalog, None))
        for i in range(count):
            copy = stmt.copy()
            applied = rule(copy, catalog, i)
            if not applied:
                continue
            a = applied[0]
            rewrites.append(Rewrite([code], a.title, a.explanation, copy, a.changes, a.assumptions))

    if len(rewrites) > 1:
        combined = stmt.copy()
        changes, assumptions, codes, titles = [], [], [], []
        for code, rule in RULES:
            for a in rule(combined, catalog, None):
                changes += a.changes
                assumptions += [x for x in a.assumptions if x not in assumptions]
                if code not in codes:
                    codes.append(code)
                    titles.append(a.title)
        if len(codes) > 1 or len(changes) > 1:
            rewrites.append(Rewrite(
                codes, "All rewrites above, applied together",
                "Every rewrite suggested above applied to the same query. " + " ".join(f"({i + 1}) {t}." for i, t in enumerate(titles)),
                combined, changes, assumptions,
            ))
    return rewrites
