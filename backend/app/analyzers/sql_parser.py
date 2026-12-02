"""SQL structure extraction with SQLGlot (MySQL dialect)."""
import logging
from dataclasses import dataclass, field

import sqlglot
from sqlglot import exp
from sqlglot.errors import ParseError, TokenError

from app.schemas.query import (
    Condition, Equality, JoinInfo, OrderItem, ParsedQuery, SubqueryInfo, SyntaxIssue, TableRef,
)

logging.getLogger("sqlglot").setLevel(logging.ERROR)

_OPERATORS = {
    "EQ": "=", "NEQ": "<>", "GT": ">", "GTE": ">=", "LT": "<", "LTE": "<=", "NullSafeEQ": "<=>",
    "Like": "LIKE", "ILike": "LIKE", "In": "IN", "Between": "BETWEEN", "Is": "IS",
    "RegexpLike": "REGEXP", "Exists": "EXISTS", "Or": "OR",
}

_STATEMENT_NAMES = {
    "Select": "SELECT", "Union": "SELECT", "Intersect": "SELECT", "Except": "SELECT",
    "Insert": "INSERT", "Update": "UPDATE", "Delete": "DELETE", "Merge": "MERGE",
    "Create": "CREATE", "Drop": "DROP", "Alter": "ALTER", "TruncateTable": "TRUNCATE",
    "Use": "USE", "Set": "SET", "Show": "SHOW", "Describe": "EXPLAIN/DESCRIBE",
    "Grant": "GRANT", "Revoke": "REVOKE", "Command": "COMMAND", "Commit": "COMMIT",
    "Rollback": "ROLLBACK", "Transaction": "TRANSACTION", "LoadData": "LOAD DATA",
}


@dataclass
class ParseOutcome:
    statements: list[exp.Expression] = field(default_factory=list)
    errors: list[SyntaxIssue] = field(default_factory=list)


def parse_sql(sql: str) -> ParseOutcome:
    text = (sql or "").strip()
    if not text:
        return ParseOutcome(errors=[SyntaxIssue(message="Enter a SQL statement.")])
    try:
        stmts = [s for s in sqlglot.parse(text, read="mysql") if s is not None]
    except ParseError as exc:
        issues = [
            SyntaxIssue(message=str(e.get("description", "Syntax error")), line=e.get("line"), col=e.get("col"))
            for e in (exc.errors or [])
        ] or [SyntaxIssue(message=str(exc))]
        return ParseOutcome(errors=issues)
    except TokenError as exc:
        return ParseOutcome(errors=[SyntaxIssue(message=f"Could not read the SQL: {exc}")])
    if not stmts:
        return ParseOutcome(errors=[SyntaxIssue(message="Enter a SQL statement.")])
    return ParseOutcome(statements=stmts)


def statement_type(stmt: exp.Expression) -> str:
    name = type(stmt).__name__
    if name == "Command":
        word = str(stmt.this or "").split(" ")[0].upper()
        return word or "COMMAND"
    return _STATEMENT_NAMES.get(name, name.upper())


def _is_select(stmt: exp.Expression) -> bool:
    return isinstance(stmt, (exp.Select, exp.SetOperation))


def func_name(node: exp.Expression) -> str:
    return (node.name if isinstance(node, exp.Anonymous) else node.sql_name()).upper()


def _main_select(root: exp.Expression) -> exp.Select | None:
    if isinstance(root, exp.Select):
        return root
    return root.find(exp.Select)


def _outside_nested_select(node: exp.Expression, boundary: exp.Expression) -> bool:
    """True when no SELECT lies between `node` and `boundary` (i.e. node is not in a subquery)."""
    p = node.parent
    while p is not None and p is not boundary:
        if isinstance(p, exp.Select):
            return False
        p = p.parent
    return True


def _columns_of(node: exp.Expression) -> list[str]:
    seen: list[str] = []
    for col in node.find_all(exp.Column):
        if _outside_nested_select(col, node) and col.sql(dialect="mysql") not in seen and not col.is_star:
            seen.append(col.sql(dialect="mysql"))
    return seen


def _functions_on_columns(node: exp.Expression) -> list[str]:
    names: list[str] = []
    for col in node.find_all(exp.Column):
        if not _outside_nested_select(col, node):
            continue
        # Report the outermost function the user wrote: SQLGlot may add inner helpers
        # (YEAR(col) becomes YEAR(TS_OR_DS_TO_DATE(col))), so the nearest Func is not the right one.
        outermost = None
        p = col.parent
        while p is not None:
            if isinstance(p, exp.Func):
                outermost = p
            if p is node:
                break
            p = p.parent
        if outermost is not None and func_name(outermost) not in names:
            names.append(func_name(outermost))
    return names


def _flatten_and(node: exp.Expression) -> list[exp.Expression]:
    if isinstance(node, exp.And):
        return _flatten_and(node.left) + _flatten_and(node.right)
    if isinstance(node, exp.Paren) and isinstance(node.this, exp.And):
        return _flatten_and(node.this)
    return [node]


def _operator(node: exp.Expression) -> str:
    if isinstance(node, exp.Paren):
        node = node.this
    if isinstance(node, exp.Not):
        return "NOT " + _operator(node.this)
    return _OPERATORS.get(type(node).__name__, type(node).__name__.upper())


def _where_conditions(main: exp.Select | None) -> tuple[list[Condition], bool]:
    where = main.args.get("where") if main else None
    if where is None:
        return [], False
    conditions = []
    has_or = False
    for leaf in _flatten_and(where.this):
        if isinstance(leaf, exp.Or) or (isinstance(leaf, exp.Paren) and isinstance(leaf.this, exp.Or)):
            has_or = True
        conditions.append(
            Condition(
                sql=leaf.sql(dialect="mysql"),
                operator=_operator(leaf),
                columns=_columns_of(leaf),
                functions_on_columns=_functions_on_columns(leaf),
            )
        )
    return conditions, has_or


def _join_kind(join: exp.Join) -> str:
    parts = [str(join.args.get(k)) for k in ("method", "side", "kind") if join.args.get(k)]
    if parts:
        return " ".join(parts) + " JOIN"
    return "INNER JOIN" if join.args.get("on") or join.args.get("using") else "CROSS JOIN (comma)"


def _joins(root: exp.Expression, main: exp.Select | None) -> list[JoinInfo]:
    result = []
    for join in root.find_all(exp.Join):
        on = join.args.get("on")
        using = join.args.get("using")
        target = join.this
        name = target.alias_or_name if isinstance(target, (exp.Table, exp.Subquery)) else target.sql(dialect="mysql")
        owner = join.find_ancestor(exp.Select)
        condition = on.sql(dialect="mysql") if on is not None else (
            "USING (" + ", ".join(c.sql(dialect="mysql") for c in using) + ")" if using else None
        )
        equalities = []
        if on is not None:
            for eq in on.find_all(exp.EQ):
                if isinstance(eq.left, exp.Column) and isinstance(eq.right, exp.Column):
                    equalities.append(Equality(left=eq.left.sql(dialect="mysql"), right=eq.right.sql(dialect="mysql")))
        result.append(
            JoinInfo(
                table=name, kind=_join_kind(join), condition=condition, equalities=equalities,
                scope="main" if owner is main else "subquery",
            )
        )
    return result


def _tables(root: exp.Expression) -> tuple[list[TableRef], list[str]]:
    ctes = [c.alias for c in root.find_all(exp.CTE) if c.alias]
    tables: list[TableRef] = []
    for t in root.find_all(exp.Table):
        if not t.name:
            continue
        if t.name in ctes and not t.args.get("db"):
            continue
        ref = TableRef(name=t.name, database=t.db or None, alias=t.alias or None)
        if ref not in tables:
            tables.append(ref)
    return tables, ctes


def _own_names(sub: exp.Select) -> set[str]:
    names = set()
    for t in sub.find_all(exp.Table):
        names.add(t.alias_or_name)
        names.add(t.name)
    for s in sub.find_all(exp.Subquery):
        if s.alias:
            names.add(s.alias)
    return names


def _subqueries(root: exp.Expression) -> list[SubqueryInfo]:
    main = _main_select(root)
    result = []
    for sub in root.find_all(exp.Select):
        if sub is main:
            continue
        # Skip set-operation branches: they are siblings of the main query, not subqueries.
        if isinstance(sub.parent, exp.SetOperation):
            continue
        parent = sub.parent
        holder = parent.parent if isinstance(parent, exp.Subquery) else parent
        if isinstance(parent, exp.CTE):
            location = f"CTE {parent.alias}"
        elif isinstance(holder, (exp.From, exp.Join)):
            location = "derived table (FROM/JOIN)"
        elif isinstance(holder, exp.In):
            location = "IN subquery"
        elif isinstance(holder, exp.Exists):
            location = "EXISTS subquery"
        elif holder is not None and holder.find_ancestor(exp.Where) is not None or isinstance(holder, exp.Where):
            location = "subquery in WHERE"
        else:
            location = "scalar subquery"
        own = _own_names(sub)
        correlated = any(c.table and c.table not in own for c in sub.find_all(exp.Column))
        result.append(SubqueryInfo(sql=sub.sql(dialect="mysql"), location=location, correlated=correlated))
    return result


def _int_or_none(node: exp.Expression | None) -> int | None:
    try:
        return int(node.sql())
    except (TypeError, ValueError, AttributeError):
        return None


def extract(stmt: exp.Expression) -> ParsedQuery:
    main = _main_select(stmt) if _is_select(stmt) else None
    tables, ctes = _tables(stmt)
    where, has_or = _where_conditions(main)
    group = main.args.get("group") if main else None
    having = main.args.get("having") if main else None
    order = main.args.get("order") if main else None
    limit = main.args.get("limit") if main else None
    set_op = type(stmt).__name__.upper() if isinstance(stmt, exp.SetOperation) else None
    return ParsedQuery(
        statement_type=statement_type(stmt),
        set_operation=set_op,
        normalized_sql=stmt.sql(dialect="mysql", pretty=True),
        tables=tables,
        ctes=ctes,
        columns=[e.sql(dialect="mysql") for e in main.expressions] if main else [],
        select_star=bool(main and any(e.is_star for e in main.expressions)),
        distinct=bool(main and main.args.get("distinct")),
        aggregates=sorted({func_name(a) for a in stmt.find_all(exp.AggFunc)}),
        where=where,
        where_has_or=has_or,
        joins=_joins(stmt, main) if _is_select(stmt) else [],
        group_by=[g.sql(dialect="mysql") for g in group.expressions] if group is not None else [],
        having=having.this.sql(dialect="mysql") if having is not None else None,
        order_by=[
            OrderItem(expression=o.this.sql(dialect="mysql"), descending=bool(o.args.get("desc")))
            for o in order.expressions
        ] if order is not None else [],
        limit=_int_or_none(limit.expression) if limit is not None else None,
        subqueries=_subqueries(stmt) if _is_select(stmt) else [],
    )
