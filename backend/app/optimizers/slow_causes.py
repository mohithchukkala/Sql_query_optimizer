"""Possible causes of a slow query, from facts QueryLens already saved for it. Pure functions; no database access.

Every cause names its evidence and is worded as something that MAY explain the time. Nothing here is a diagnosis:
only the plan, the parsed structure and the saved estimate are available, not a profile of the actual run.
"""
import re

import sqlglot
from sqlglot import exp

from app.schemas.slow_queries import Cause

LARGE_ESTIMATE_ROWS = 50_000
MANY_JOINS = 3
LEADING_WILDCARD = re.compile(r"\blike\s+'%", re.IGNORECASE)


def _quote(items: list[str], n: int = 3) -> str:
    shown = "; ".join(items[:n])
    return shown + (f" (and {len(items) - n} more)" if len(items) > n else "")


def _wraps_a_column_in_a_function(condition_sql: str) -> bool:
    """True when the condition applies a function (YEAR, LOWER, CAST, ...) to a column outside any nested subquery.

    The saved parse lists logical operators such as OR as "functions" (SQLGlot treats them as function nodes), which
    would be a false alarm for every OR query and would hide a real function inside the OR. So the condition's own
    text is examined instead.
    """
    try:
        node = sqlglot.parse_one(condition_sql, read="mysql")
    except sqlglot.errors.SqlglotError:
        return False
    for fn in node.find_all(exp.Func):
        if isinstance(fn, exp.Connector) or fn.find_ancestor(exp.Select) is not None:
            continue
        if fn.find(exp.Column) is not None:
            return True
    return False


def causes_for(parsed: dict | None, *, full_scan, used_index, est_rows, time_ms: float, time_source) -> list[Cause]:
    out: list[Cause] = []
    parsed = parsed or {}

    if time_source == "TIMEOUT":
        out.append(Cause(
            code="TIMED_OUT", title="It did not finish within the time limit",
            evidence=f"It was stopped after {time_ms:,.0f} ms, the query time limit. The real time is longer and unknown.",
            hint="Narrow the query with a stricter filter or a LIMIT, or look at the recommendations below.",
        ))

    if full_scan is True:
        also = " and no index is used at all" if used_index is False else ""
        out.append(Cause(
            code="FULL_TABLE_SCAN", title="It reads a whole table",
            evidence=f"The saved plan has a full table scan{also}.",
            hint="An index on the filtered or joined columns may let MySQL read far fewer rows.",
        ))
    elif used_index is False:
        out.append(Cause(
            code="NO_INDEX", title="It uses no index",
            evidence="The saved plan uses no index.",
            hint="Check whether the filtered or joined columns could be indexed.",
        ))

    if est_rows is not None and est_rows >= LARGE_ESTIMATE_ROWS:
        out.append(Cause(
            code="LARGE_ESTIMATE", title="MySQL expects to read many rows",
            evidence=f"The optimizer estimated about {est_rows:,} rows examined (an estimate, not a measurement).",
            hint="Filtering earlier, or an index that matches the filter, usually reduces this.",
        ))

    if parsed.get("select_star"):
        out.append(Cause(
            code="SELECT_STAR", title="It selects every column",
            evidence="The query uses SELECT *.",
            hint="Listing only the needed columns reduces the data read and sent, and can allow a covering index.",
        ))

    conditions = parsed.get("where") or []
    wrapped = [c["sql"] for c in conditions if _wraps_a_column_in_a_function(c["sql"])]
    if wrapped:
        out.append(Cause(
            code="FUNCTION_ON_COLUMN", title="A function is applied to a filtered column",
            evidence=f"Condition(s): {_quote(wrapped)}.",
            hint="MySQL usually cannot use an index on a column that is wrapped in a function; compare the bare column to a range instead.",
        ))

    wildcard = [c["sql"] for c in conditions if c.get("operator") == "LIKE" and LEADING_WILDCARD.search(c["sql"])]
    if wildcard:
        out.append(Cause(
            code="LEADING_WILDCARD", title="A LIKE pattern starts with a wildcard",
            evidence=f"Condition(s): {_quote(wildcard)}.",
            hint="A pattern that starts with % cannot use a normal index; a pattern that starts with fixed text can.",
        ))

    if parsed.get("where_has_or"):
        out.append(Cause(
            code="OR_CONDITIONS", title="The filter uses OR",
            evidence="The WHERE clause contains OR.",
            hint="OR across different columns often prevents index use; separate queries or IN on one column can help when they mean the same.",
        ))

    correlated = [s["sql"] for s in (parsed.get("subqueries") or []) if s.get("correlated")]
    if correlated:
        out.append(Cause(
            code="CORRELATED_SUBQUERY", title="A subquery runs once for every outer row",
            evidence=f"Correlated subquery: {_quote(correlated, 1)}.",
            hint="Computing the aggregate once per group in a joined derived table often removes the repeated work.",
        ))

    if parsed.get("order_by") and parsed.get("limit") is None:
        out.append(Cause(
            code="ORDER_WITHOUT_LIMIT", title="It sorts everything and returns it all",
            evidence="The query has ORDER BY and no LIMIT.",
            hint="If only the first rows are needed, add a LIMIT; an index on the sort column can avoid the sort.",
        ))

    main_joins = [j for j in (parsed.get("joins") or []) if j.get("scope") == "main"]
    if len(main_joins) >= MANY_JOINS:
        out.append(Cause(
            code="MANY_JOINS", title="It joins many tables",
            evidence=f"The query has {len(main_joins)} joins.",
            hint="Make sure every join column is indexed on the joined table.",
        ))
    return out
