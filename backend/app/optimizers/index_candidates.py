"""Works out, for every table in a query, which columns are used for what.

Pure function of the SQL syntax tree plus the list of real table/column names (so unqualified
columns can be resolved). It decides nothing about whether an index is worth creating; that is
index_recommender's job, using statistics and existing indexes.

Each SELECT (the main query, subqueries, CTE bodies) is its own scope with its own tables.
"""
from dataclasses import dataclass, field

from sqlglot import exp

from app.analyzers.sql_parser import _functions_on_columns  # same "outermost function" logic as the parser

_EQ = (exp.EQ, exp.NullSafeEQ)
_RANGE = (exp.GT, exp.GTE, exp.LT, exp.LTE)
_COMPARE = _EQ + _RANGE + (exp.NEQ,)
MAX_KEY_COLUMNS = 4


@dataclass
class JoinUse:
    column: str
    other_alias: str
    other_table: str
    other_column: str


@dataclass
class Need:
    """Everything one scope asks of one table."""
    table: str                                   # real table name (as stored in the database)
    alias: str                                   # name the SQL uses (alias, or the table name)
    scope: int
    eq: list[str] = field(default_factory=list)          # =, IN (...), IS NULL, correlated =
    range: list[str] = field(default_factory=list)       # <, <=, >, >=, BETWEEN, LIKE 'abc%'
    join: list[JoinUse] = field(default_factory=list)    # col = col of another table in the same scope
    correlated: list[str] = field(default_factory=list)  # equality with a value from an outer query (subset of eq)
    group: list[str] = field(default_factory=list)
    order: list[tuple[str, bool]] = field(default_factory=list)  # (column, descending)
    has_limit: bool = False
    local_predicates: list[str] = field(default_factory=list)    # constant-only filters, SQL text with alias qualifiers
    blocked: list[str] = field(default_factory=list)             # why some conditions cannot use an index
    notes: list[str] = field(default_factory=list)

    def uses_anything(self) -> bool:
        return bool(self.eq or self.range or self.join or self.group or self.order or self.blocked)


class SchemaNames:
    """Case-insensitive lookup of real table and column names."""

    def __init__(self, tables: dict[str, list[str]]):
        self._tables = {t.casefold(): t for t in tables}
        self._columns = {t: {c.casefold(): c for c in cols} for t, cols in tables.items()}

    def table(self, name: str | None) -> str | None:
        return self._tables.get((name or "").casefold())

    def column(self, table: str, name: str) -> str | None:
        return self._columns.get(table, {}).get((name or "").casefold())

    def tables_with_column(self, aliases: dict[str, str | None], name: str) -> list[str]:
        return [a for a, t in aliases.items() if t and self.column(t, name)]


def _flatten_and(node: exp.Expression) -> list[exp.Expression]:
    if isinstance(node, exp.And):
        return _flatten_and(node.left) + _flatten_and(node.right)
    if isinstance(node, exp.Paren) and isinstance(node.this, exp.And):
        return _flatten_and(node.this)
    return [node]


def _own_columns(node: exp.Expression) -> list[exp.Column]:
    """Columns in `node` that are not inside a nested SELECT."""
    out = []
    for col in node.find_all(exp.Column):
        p = col.parent
        nested = False
        while p is not None and p is not node:
            if isinstance(p, exp.Select):
                nested = True
                break
            p = p.parent
        if not nested and not col.is_star:
            out.append(col)
    return out


def _has_subquery(node: exp.Expression) -> bool:
    return node.find(exp.Select) is not None


class _Scope:
    def __init__(self, select: exp.Select, scope_id: int, names: SchemaNames):
        self.select = select
        self.id = scope_id
        self.names = names
        self.aliases: dict[str, str | None] = {}   # alias -> real table (None for derived tables)
        self.needs: dict[str, Need] = {}
        from_ = select.args.get("from_") or select.args.get("from")
        items = ([from_.this] if from_ is not None else []) + [j.this for j in select.args.get("joins", [])]
        for item in items:
            if isinstance(item, exp.Table):
                real = names.table(item.name)
                self.aliases[item.alias_or_name] = real
            elif isinstance(item, exp.Subquery) and item.alias:
                self.aliases[item.alias] = None
        for alias, real in self.aliases.items():
            if real:
                self.needs[alias] = Need(table=real, alias=alias, scope=scope_id)
        self.real_tables = [a for a, t in self.aliases.items() if t]
        self.single_table = len(self.aliases) == 1 and len(self.real_tables) == 1

    def resolve(self, col: exp.Column) -> tuple[str, str] | str | None:
        """(alias, canonical column) for a column of this scope, 'outer' for an outer-query reference, None if unknown."""
        qualifier = col.table
        if qualifier:
            for alias in self.aliases:
                if alias.casefold() == qualifier.casefold():
                    real = self.aliases[alias]
                    canon = self.names.column(real, col.name) if real else None
                    return (alias, canon) if canon else None
            return "outer"
        owners = self.names.tables_with_column(self.aliases, col.name)
        if len(owners) == 1:
            return owners[0], self.names.column(self.aliases[owners[0]], col.name)
        return None

    def qualified_sql(self, node: exp.Expression, alias: str) -> str:
        """SQL of a predicate with every column re-qualified by `alias` (db/catalog prefixes dropped)."""
        copy = node.copy()
        for col in copy.find_all(exp.Column):
            col.set("db", None)
            col.set("catalog", None)
            col.set("table", exp.to_identifier(alias))
        return copy.sql(dialect="mysql")


def _add(lst: list, value) -> None:
    if value not in lst:
        lst.append(value)


def _block(need: Need, message: str) -> None:
    if message not in need.blocked:
        need.blocked.append(message)


def _classify_leaf(scope: _Scope, leaf: exp.Expression) -> None:
    node = leaf
    while isinstance(node, exp.Paren) and not isinstance(node.this, exp.Or):
        node = node.this

    if isinstance(node, exp.Not):
        return  # NOT IN / NOT LIKE / IS NOT NULL: an index cannot narrow these usefully

    if isinstance(node, exp.Paren):  # (a OR b)
        involved = {r[0] for c in _own_columns(node) if isinstance((r := scope.resolve(c)), tuple)}
        for alias in involved:
            _block(scope.needs[alias], f"`{node.sql(dialect='mysql')}` combines columns with OR, so one index cannot serve every branch")
        return

    if isinstance(node, exp.Or):
        _classify_leaf(scope, exp.Paren(this=node))
        return

    if isinstance(node, _COMPARE):
        left, right = node.left, node.right
        lcol, rcol = isinstance(left, exp.Column), isinstance(right, exp.Column)
        if lcol and rcol:
            _join_pair(scope, node)
            return
        if lcol or rcol:
            col, other = (left, right) if lcol else (right, left)
            _column_vs_value(scope, node, col, other)
            return
        _wrapped_column(scope, node)
        return

    if isinstance(node, exp.Between) and isinstance(node.this, exp.Column):
        low, high = node.args.get("low"), node.args.get("high")
        _record(scope, node, node.this, "range", [low, high])
        return

    if isinstance(node, exp.In):
        if isinstance(node.this, exp.Column):
            values = node.args.get("expressions") or []
            _record(scope, node, node.this, "eq", values, subquery=node.args.get("query") is not None)
        else:
            _wrapped_column(scope, node)
        return

    if isinstance(node, exp.Like) and isinstance(node.this, exp.Column):
        pattern = node.expression
        text = pattern.name if isinstance(pattern, exp.Literal) and pattern.is_string else None
        resolved = scope.resolve(node.this)
        if text and not text.startswith(("%", "_")):
            _record(scope, node, node.this, "range", [pattern])
        elif isinstance(resolved, tuple):
            _block(scope.needs[resolved[0]], f"`{node.sql(dialect='mysql')}` starts with a wildcard, so a B-tree index cannot narrow it")
        return

    if isinstance(node, exp.Is) and isinstance(node.this, exp.Column) and isinstance(node.expression, exp.Null):
        _record(scope, node, node.this, "eq", [])
        return

    if isinstance(node, (exp.Like, exp.ILike)):
        _wrapped_column(scope, node)


def _record(scope: _Scope, node: exp.Expression, col: exp.Column, kind: str, values: list, subquery: bool = False) -> None:
    resolved = scope.resolve(col)
    if not isinstance(resolved, tuple):
        return
    alias, name = resolved
    need = scope.needs[alias]
    if kind == "eq":
        _add(need.eq, name)
    else:
        _add(need.range, name)
    # Constant-only predicates can be counted against the real table to measure how selective they are.
    constant = (not subquery) and not _has_subquery(node) and all(
        v is None or not list(v.find_all(exp.Column)) for v in values
    )
    if constant:
        sql = scope.qualified_sql(node, alias)
        if sql not in need.local_predicates:
            need.local_predicates.append(sql)


def _column_vs_value(scope: _Scope, node: exp.Expression, col: exp.Column, other: exp.Expression) -> None:
    resolved = scope.resolve(col)
    if not isinstance(resolved, tuple):
        return
    if isinstance(node, exp.NEQ):
        return
    kind = "eq" if isinstance(node, _EQ) else "range"
    other_cols = _own_columns(other)
    resolved_other = [scope.resolve(c) for c in other_cols]
    if any(isinstance(r, tuple) for r in resolved_other):
        return  # an expression joining two tables of this scope (e.g. a.x = b.y + 1): not a plain lookup
    need = scope.needs[resolved[0]]
    if other_cols or _has_subquery(other):
        # Value comes from an outer query row or a subquery result: usable as a lookup key, but not measurable here.
        if kind == "eq" and other_cols:
            _add(need.eq, resolved[1])
            _add(need.correlated, resolved[1])
        elif kind == "eq":
            _add(need.eq, resolved[1])
        else:
            _add(need.range, resolved[1])
        return
    _record(scope, node, col, kind, [other])


def _join_pair(scope: _Scope, node: exp.Expression) -> None:
    if not isinstance(node, _EQ):
        return
    a, b = scope.resolve(node.left), scope.resolve(node.right)
    if isinstance(a, tuple) and isinstance(b, tuple):
        if a[0] == b[0]:
            return  # two columns of the same table
        scope.needs[a[0]].join.append(JoinUse(a[1], b[0], scope.aliases[b[0]], b[1]))
        scope.needs[b[0]].join.append(JoinUse(b[1], a[0], scope.aliases[a[0]], a[1]))
    elif isinstance(a, tuple) and b == "outer":
        _add(scope.needs[a[0]].eq, a[1])
        _add(scope.needs[a[0]].correlated, a[1])
    elif isinstance(b, tuple) and a == "outer":
        _add(scope.needs[b[0]].eq, b[1])
        _add(scope.needs[b[0]].correlated, b[1])


def _wrapped_column(scope: _Scope, node: exp.Expression) -> None:
    """A condition whose column is inside a function or expression: an index on the column cannot be used."""
    functions = _functions_on_columns(node)
    for col in _own_columns(node):
        resolved = scope.resolve(col)
        if not isinstance(resolved, tuple):
            continue
        what = f"{', '.join(f + '()' for f in functions)} around" if functions else "an expression on"
        _block(
            scope.needs[resolved[0]],
            f"`{node.sql(dialect='mysql')}` puts {what} column `{resolved[1]}`, which prevents index use. Rewrite the condition so the column stands alone.",
        )


def _group_order(scope: _Scope) -> None:
    sel = scope.select
    group = sel.args.get("group")
    order = sel.args.get("order")
    limit = sel.args.get("limit") is not None

    def cols_of(exprs, getter=lambda e: e):
        out = []
        for e in exprs:
            target = getter(e)
            if not isinstance(target, exp.Column):
                return None
            r = scope.resolve(target)
            if not isinstance(r, tuple):
                return None
            out.append((r, e))
        return out

    if group is not None:
        resolved = cols_of(group.expressions)
        if resolved and scope.single_table and len({r[0][0] for r in resolved}) == 1:
            need = scope.needs[resolved[0][0][0]]
            for (alias, name), _ in resolved:
                _add(need.group, name)
        elif resolved:
            for (alias, _), _e in resolved:
                scope.needs[alias].notes.append("GROUP BY over a join cannot be served by a single-table index; not analyzed.")
    if order is not None:
        resolved = cols_of(order.expressions, lambda o: o.this)
        if resolved and scope.single_table:
            need = scope.needs[resolved[0][0][0]]
            need.has_limit = limit
            for ((alias, name), o) in resolved:
                if all(name != n for n, _ in need.order):
                    need.order.append((name, bool(o.args.get("desc"))))
        elif resolved:
            for (alias, _), _o in resolved:
                scope.needs[alias].notes.append("ORDER BY over a join is not analyzed: the index would only help if this table is read first.")
    for need in scope.needs.values():
        need.has_limit = limit


def analyze_scopes(stmt: exp.Expression, names: SchemaNames) -> list[Need]:
    needs: list[Need] = []
    for i, select in enumerate(stmt.find_all(exp.Select)):
        scope = _Scope(select, i, names)
        if not scope.needs:
            continue
        where = select.args.get("where")
        if where is not None:
            for leaf in _flatten_and(where.this):
                _classify_leaf(scope, leaf)
        for join in select.args.get("joins", []):
            target = join.this
            on = join.args.get("on")
            if on is not None:
                for leaf in _flatten_and(on):
                    _classify_leaf(scope, leaf)
            for ident in join.args.get("using") or []:
                name = ident.name
                right = target.alias_or_name if isinstance(target, (exp.Table, exp.Subquery)) else None
                left = next((a for a in scope.aliases if a != right and scope.aliases[a] and names.column(scope.aliases[a], name)), None)
                if right in scope.needs and left in scope.needs and names.column(scope.aliases[right], name):
                    scope.needs[right].join.append(JoinUse(names.column(scope.aliases[right], name), left, scope.aliases[left], names.column(scope.aliases[left], name)))
                    scope.needs[left].join.append(JoinUse(names.column(scope.aliases[left], name), right, scope.aliases[right], names.column(scope.aliases[right], name)))
        _group_order(scope)
        needs.extend(n for n in scope.needs.values() if n.uses_anything())
    return needs
