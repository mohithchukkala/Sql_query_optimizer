"""Turns real MySQL EXPLAIN output into structured data, findings and plain English.

Inputs are exactly what MySQL returned:
  * EXPLAIN FORMAT=JSON     -> per-table access details (optimizer estimates)
  * EXPLAIN FORMAT=TREE / EXPLAIN ANALYZE -> operator tree; ANALYZE adds measured time and rows
Nothing here invents numbers: every figure is either copied from MySQL or summed from copied figures.
"""
import json
import re

from app.schemas.plan import (
    ActualMetrics, ExplainStep, Finding, PlanNode, PlanSummary, TableAccess,
)

LARGE_SCAN_ROWS = 10_000
MEDIUM_SCAN_ROWS = 1_000
SEVERITY_ORDER = {"high": 0, "medium": 1, "low": 2, "ok": 3}


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _int(v):
    f = _num(v)
    return int(round(f)) if f is not None else None


# --------------------------------------------------------------------------- JSON plan

class _Collector:
    def __init__(self):
        self.tables: list[dict] = []
        self.ops: list[dict] = []
        self.subqueries: list[dict] = []
        self.messages: list[str] = []
        self.rows_examined = 0.0
        self.any_rows = False

    def block(self, qb: dict, ctx: dict, loops: float = 1.0):
        if "message" in qb:
            self.messages.append(str(qb["message"]))
        for key, val in qb.items():
            if key == "table":
                self.table(val, ctx, loops)
            elif key == "nested_loop":
                self.nested(val, ctx, loops)
            elif key in ("ordering_operation", "grouping_operation", "duplicates_removal", "windowing"):
                self.ops.append({"type": key, **{k: v for k, v in val.items() if isinstance(v, (bool, str))}})
                self.block(val, ctx, loops)
            elif key == "union_result":
                self.ops.append({"type": "union_result", "using_temporary_table": bool(val.get("using_temporary_table"))})
                for spec in val.get("query_specifications", []):
                    self.block(spec.get("query_block", {}), ctx, loops)
            elif key in ("attached_subqueries", "optimized_away_subqueries"):
                self.subquery_blocks(val, ctx, loops, optimized_away=key == "optimized_away_subqueries")

    def subquery_blocks(self, items: list, ctx: dict, runs: float, optimized_away: bool = False, per_run: bool = False):
        """`runs` is how often a dependent, non-cacheable subquery is executed when `per_run` is set (once per outer row)."""
        for sq in items:
            dependent = bool(sq.get("dependent"))
            cacheable = bool(sq.get("cacheable", True))
            self.subqueries.append({"dependent": dependent, "cacheable": cacheable, "optimized_away": optimized_away})
            repeated = dependent and not cacheable
            self.block(sq.get("query_block", {}), {**ctx, "dependent": repeated}, runs if (repeated or not per_run) else 1.0)

    def nested(self, items: list, ctx: dict, loops: float):
        current = loops
        for item in items:
            if "table" in item:
                rec = self.table(item["table"], ctx, current)
                current = max(1.0, rec["est_rows_produced"] or 1)
            else:
                self.block(item, ctx, current)

    def table(self, t: dict, ctx: dict, loops: float) -> dict:
        cost = t.get("cost_info", {}) or {}
        per_scan = _int(t.get("rows_examined_per_scan"))
        buffered = any(m in str(t.get("using_join_buffer") or "").lower() for m in ("hash join", "block nested loop"))
        if buffered:  # a join buffer reads this table once, not once per row of the tables before it
            loops = 1.0
        rec = {
            "position": len(self.tables) + 1,
            "table": t.get("table_name", "?"),
            "access_type": t.get("access_type"),
            "possible_keys": list(t.get("possible_keys", []) or []),
            "key": t.get("key"),
            "used_key_parts": list(t.get("used_key_parts", []) or []),
            "key_length": t.get("key_length"),
            "ref": list(t.get("ref", []) or []),
            "est_rows_examined_per_scan": per_scan,
            "est_rows_produced": _int(t.get("rows_produced_per_join")),
            "est_filtered_pct": _num(t.get("filtered")),
            "est_loops": int(round(loops)),
            "read_cost": _num(cost.get("read_cost")),
            "prefix_cost": _num(cost.get("prefix_cost")),
            "attached_condition": t.get("attached_condition"),
            "covering_index": bool(t.get("using_index")),
            "index_condition_pushdown": bool(t.get("index_condition")),
            "join_buffer": t.get("using_join_buffer"),
            "derived": "materialized_from_subquery" in t or str(t.get("table_name", "")).startswith("<"),
            "in_dependent_subquery": bool(ctx.get("dependent")),
        }
        self.tables.append(rec)
        if per_scan is not None:
            self.rows_examined += per_scan * loops
            self.any_rows = True
        mat = t.get("materialized_from_subquery")
        if mat:
            self.block(mat.get("query_block", {}), ctx, 1.0)
        # Subqueries attached to this table's condition run for each row that gets that far.
        self.subquery_blocks(t.get("attached_subqueries") or [], ctx, max(1.0, float(rec["est_rows_produced"] or 1)), per_run=True)
        return rec


def parse_json_plan(plan_json: dict, database: str | None = None) -> dict:
    qb = plan_json.get("query_block", {})
    c = _Collector()
    c.block(qb, {})
    cost = _num((qb.get("cost_info") or {}).get("query_cost"))
    if database:  # MySQL prints `db`.`table`.`col`; the database prefix is just noise here
        for t in c.tables:
            if t["attached_condition"]:
                t["attached_condition"] = t["attached_condition"].replace(f"`{database}`.", "")
    return {
        "tables": [TableAccess(**t) for t in c.tables],
        "ops": c.ops,
        "subqueries": c.subqueries,
        "messages": c.messages,
        "query_cost": cost,
        "rows_examined": int(round(c.rows_examined)) if c.any_rows else None,
    }


def loads_plan(text: str) -> dict:
    return json.loads(text)


# --------------------------------------------------------------------------- tree plan

_NUM = r"\d+(?:\.\d+)?(?:e[+-]?\d+)?"
_NODE = re.compile(r"^(?P<indent> *)-> ?(?P<body>.*)$")
_COST = re.compile(rf"\(cost=(?P<c1>{_NUM})(?:\.\.(?P<c2>{_NUM}))? rows=(?P<rows>{_NUM})\)")
_ACTUAL = re.compile(rf"\(actual time=(?P<t1>{_NUM})\.\.(?P<t2>{_NUM}) rows=(?P<r>{_NUM}) loops=(?P<l>\d+)\)")
_OP_END = re.compile(r"\s+\((?:cost=|actual time=|never executed)")
_TABLE = re.compile(r"(?:scan|lookup|search|range scan|from)(?: on)? (?P<t>[`\w<>.$-]+)")
_INDEX = re.compile(r" using (?P<i>[`\w$-]+)")

_KINDS = [
    (r"^Nested loop", "JOIN"),
    (r"hash join", "JOIN"),
    (r"^Filter:", "FILTER"),
    (r"^Sort", "SORT"),
    (r"^(Group )?[Aa]ggregate", "AGGREGATE"),
    (r"^Limit", "LIMIT"),
    (r"^Table scan on", "TABLE_SCAN"),
    (r"^(Covering )?[Ii]ndex scan on", "INDEX_SCAN"),
    (r"^(Single-row )?(covering )?[Ii]ndex lookup on", "INDEX_LOOKUP"),
    (r"^(Covering )?[Ii]ndex range scan on", "INDEX_RANGE"),
    (r"^Constant row from", "INDEX_LOOKUP"),
    (r"^Select #", "SUBQUERY"),
    (r"^(Materialize|Temporary table|Stream results)", "TEMP"),
]
_TABLE_ACCESS_KINDS = {"TABLE_SCAN", "INDEX_SCAN", "INDEX_LOOKUP", "INDEX_RANGE"}


def _kind(op: str) -> str:
    for pattern, kind in _KINDS:
        if re.search(pattern, op):
            return kind
    return "OTHER"


def parse_tree(text: str) -> list[PlanNode]:
    nodes: list[PlanNode] = []
    stack: dict[int, int] = {}
    for line in text.splitlines():
        m = _NODE.match(line)
        if not m:
            continue
        depth = len(m["indent"]) // 4
        body = m["body"]
        end = _OP_END.search(body)
        operation = (body[: end.start()] if end else body).strip()
        cost = _COST.search(body)
        actual = _ACTUAL.search(body)
        kind = _kind(operation)
        tbl = _TABLE.search(operation) if kind in _TABLE_ACCESS_KINDS else None
        idx = _INDEX.search(operation) if kind in _TABLE_ACCESS_KINDS else None
        node = PlanNode(
            id=len(nodes),
            parent=stack.get(depth - 1) if depth > 0 else None,
            depth=depth,
            operation=operation,
            kind=kind,
            table=tbl["t"].strip("`") if tbl else None,
            index=idx["i"].strip("`") if idx else None,
            est_cost=_num(cost["c2"] or cost["c1"]) if cost else None,
            est_rows=_num(cost["rows"]) if cost else None,
            actual_first_row_ms=_num(actual["t1"]) if actual else None,
            actual_ms=_num(actual["t2"]) if actual else None,
            actual_rows=_num(actual["r"]) if actual else None,
            loops=int(actual["l"]) if actual else None,
            never_executed="(never executed)" in body,
            flags=[],
        )
        node.flags = _node_flags(node)
        nodes.append(node)
        stack[depth] = node.id
    return nodes


def _node_flags(n: PlanNode) -> list[str]:
    flags = []
    real_table = n.table is not None and not n.table.startswith("<")
    rows = n.actual_rows if n.actual_rows is not None else n.est_rows
    if n.kind == "TABLE_SCAN" and real_table and (rows or 0) >= MEDIUM_SCAN_ROWS:
        flags.append("full_table_scan")
    if n.kind == "INDEX_SCAN" and (rows or 0) >= MEDIUM_SCAN_ROWS:
        flags.append("full_index_scan")
    if n.kind == "SORT":
        flags.append("sort")
    if "temporary" in n.operation.lower():
        flags.append("temporary_table")
    if "hash join" in n.operation:
        flags.append("hash_join")
    if n.never_executed:
        flags.append("never_executed")
    if n.kind in _TABLE_ACCESS_KINDS and n.est_rows and n.actual_rows is not None and not n.never_executed:
        hi, lo = max(n.est_rows, n.actual_rows), min(n.est_rows, n.actual_rows)
        if hi >= 100 and (lo == 0 or hi / lo >= 10):
            flags.append("estimate_mismatch")
    return flags


def actual_metrics(nodes: list[PlanNode], wall_ms: float) -> ActualMetrics:
    root = nodes[0] if nodes else None
    read = 0.0
    for n in nodes:
        if n.kind in _TABLE_ACCESS_KINDS and n.actual_rows is not None and not (n.table or "").startswith("<"):
            read += n.actual_rows * (n.loops or 1)
    return ActualMetrics(
        time_ms=root.actual_ms if root else None,
        time_note="Measured by MySQL inside EXPLAIN ANALYZE: time until the last row was produced (milliseconds).",
        rows_returned=root.actual_rows if root else None,
        rows_read_from_tables=read,
        rows_note="Rows actually read from base tables, summed over all loops. Not the optimizer's estimate.",
        explain_analyze_wall_ms=round(wall_ms, 3),
    )


# --------------------------------------------------------------------------- findings

def _fmt(n) -> str:
    return f"{n:,.0f}" if n is not None else "an unknown number of"


def _has_sort(parsed: dict, nodes: list[PlanNode]) -> bool:
    """A sort exists if the JSON plan says filesort OR the operator tree contains a Sort node.

    The tree is checked too because for GROUP BY ... ORDER BY the JSON can say
    "using_filesort": false while the tree still shows an explicit Sort step.
    """
    ordering = any(o["type"] == "ordering_operation" for o in parsed["ops"])
    return any(o.get("using_filesort") and o["type"] == "ordering_operation" for o in parsed["ops"]) or (
        ordering and any(n.kind == "SORT" for n in nodes)
    )


def build_findings(parsed: dict, nodes: list[PlanNode], sql_conditions: list) -> list[Finding]:
    tables: list[TableAccess] = parsed["tables"]
    findings: list[Finding] = []

    for t in tables:
        rows = t.est_rows_examined_per_scan
        total = (rows or 0) * (t.est_loops or 1)
        if t.access_type == "ALL" and not t.derived:
            if total >= LARGE_SCAN_ROWS:
                sev = "high"
            elif total >= MEDIUM_SCAN_ROWS:
                sev = "medium"
            else:
                sev = "ok"
            if sev == "ok":
                findings.append(Finding(
                    code="SMALL_TABLE_SCAN", severity="ok", table=t.table,
                    title=f"Full scan of small table {t.table}",
                    detail=f"MySQL reads all ~{_fmt(rows)} rows of {t.table}. At this size a scan is cheap and an index would not help much.",
                ))
            else:
                why = (
                    f"Indexes exist that could apply ({', '.join(t.possible_keys)}) but the optimizer judged a scan cheaper."
                    if t.possible_keys else "No existing index can serve this access."
                )
                cond = f" It then filters rows with: {t.attached_condition}." if t.attached_condition else ""
                loops = f" across ~{_fmt(t.est_loops)} repeated lookups" if (t.est_loops or 1) > 1 else ""
                findings.append(Finding(
                    code="FULL_TABLE_SCAN", severity=sev, table=t.table,
                    title=f"Full table scan on {t.table}",
                    detail=f"MySQL reads about {_fmt(total)} rows of {t.table}{loops}.{cond} {why}",
                ))
                if t.est_filtered_pct is not None and t.est_filtered_pct < 10 and total >= MEDIUM_SCAN_ROWS:
                    findings.append(Finding(
                        code="LOW_SELECTIVITY_SCAN", severity="medium", table=t.table,
                        title=f"Most rows read from {t.table} are thrown away",
                        detail=f"Only about {t.est_filtered_pct:.1f}% of the rows read are expected to match the filter, so a selective index could skip most of the work.",
                    ))
        elif t.access_type == "index" and not t.derived:
            sev = "medium" if total >= MEDIUM_SCAN_ROWS else "low"
            kind = "covering index" if t.covering_index else "index"
            findings.append(Finding(
                code="FULL_INDEX_SCAN", severity=sev, table=t.table,
                title=f"Full {kind} scan on {t.table}",
                detail=f"MySQL reads every entry of index {t.key} (~{_fmt(rows)} entries). That is cheaper than reading the table, but it still touches every row.",
            ))
        elif not t.derived and t.key and t.access_type in {"ref", "eq_ref", "range", "const", "system", "ref_or_null", "index_merge", "fulltext"}:
            findings.append(Finding(
                code="INDEX_USED", severity="ok", table=t.table,
                title=f"{t.table} is accessed through index {t.key}",
                detail=f"Access type {t.access_type} on ({', '.join(t.used_key_parts) or t.key}): MySQL goes straight to matching rows instead of scanning the table.",
            ))
        if t.covering_index and t.key:
            findings.append(Finding(
                code="COVERING_INDEX", severity="ok", table=t.table,
                title=f"Index {t.key} covers the query for {t.table}",
                detail="All needed columns are stored in the index, so MySQL does not have to read the table rows.",
            ))
        if t.join_buffer:
            findings.append(Finding(
                code="JOIN_WITHOUT_INDEX", severity="medium", table=t.table,
                title=f"Join into {t.table} uses a join buffer ({t.join_buffer})",
                detail=f"No usable index lets MySQL look up matching {t.table} rows for each outer row, so it buffers rows in memory and compares them in bulk. An index on the join column usually avoids this.",
            ))
        if t.in_dependent_subquery:
            findings.append(Finding(
                code="DEPENDENT_SUBQUERY", severity="medium", table=t.table,
                title=f"{t.table} is read inside a correlated subquery",
                detail="MySQL re-runs this part of the query for each row of the outer query, so its cost is multiplied by the number of outer rows.",
            ))

    if _has_sort(parsed, nodes):
        findings.append(Finding(
            code="FILESORT", severity="medium", title="Result is sorted with a filesort",
            detail="No index provides rows in the requested ORDER BY order, so MySQL sorts the rows itself (in memory, spilling to disk if large).",
        ))

    for op in parsed["ops"]:
        if op["type"] in ("grouping_operation", "duplicates_removal", "union_result") and op.get("using_temporary_table"):
            findings.append(Finding(
                code="TEMPORARY_TABLE", severity="medium", title="A temporary table is used",
                detail="MySQL builds an internal temporary table to group, de-duplicate or combine rows. An index matching the GROUP BY / DISTINCT columns can avoid it.",
            ))
        if op["type"] == "grouping_operation" and op.get("using_filesort"):
            findings.append(Finding(
                code="FILESORT_GROUPING", severity="low", title="Grouping needs a sort",
                detail="Rows are not already ordered by the GROUP BY columns, so MySQL sorts them to group them.",
            ))

    for cond in sql_conditions:
        if cond.functions_on_columns:
            cols = ", ".join(cond.columns) or "a column"
            fns = ", ".join(f"{f}()" for f in cond.functions_on_columns)
            findings.append(Finding(
                code="FUNCTION_ON_COLUMN", severity="medium",
                title=f"{fns} wraps {cols} in the WHERE clause",
                detail=f"In `{cond.sql}` MySQL must run the function on every row, so a normal index on the column cannot be used. Rewriting the condition as a plain comparison on the column often allows an index.",
            ))
        if cond.operator.endswith("LIKE") and re.search(r"LIKE\s+'%", cond.sql, re.IGNORECASE):
            findings.append(Finding(
                code="LEADING_WILDCARD", severity="medium",
                title="LIKE pattern starts with a wildcard",
                detail=f"In `{cond.sql}` the pattern begins with %, so a B-tree index cannot narrow the search; every value must be checked.",
            ))

    for n in nodes:
        if "estimate_mismatch" in n.flags:
            findings.append(Finding(
                code="ESTIMATE_MISMATCH", severity="low", table=n.table,
                title=f"Optimizer estimate was far from reality ({n.operation[:60]})",
                detail=f"The optimizer expected ~{_fmt(n.est_rows)} rows per loop but MySQL actually found ~{_fmt(n.actual_rows)}. Stale table statistics (ANALYZE TABLE) or skewed data can cause this, and it can lead to a poor plan.",
            ))

    findings.sort(key=lambda f: SEVERITY_ORDER.get(f.severity, 9))
    return findings


def build_summary(parsed: dict, nodes: list[PlanNode]) -> PlanSummary:
    tables: list[TableAccess] = parsed["tables"]
    ops = parsed["ops"]
    return PlanSummary(
        uses_index=any(t.key for t in tables),
        indexes_used=sorted({f"{t.table}.{t.key}" for t in tables if t.key}),
        full_table_scans=[t.table for t in tables if t.access_type == "ALL" and not t.derived],
        full_index_scans=[t.table for t in tables if t.access_type == "index" and not t.derived],
        uses_filesort=_has_sort(parsed, nodes),
        uses_temporary_table=any(o.get("using_temporary_table") for o in ops),
        uses_join_buffer=any(t.join_buffer for t in tables),
        join_count=max(0, len([t for t in tables if not t.derived]) - 1),
    )


# --------------------------------------------------------------------------- plain English

def _describe(t: TableAccess) -> str:
    name = f"`{t.table}`"
    rows = t.est_rows_examined_per_scan
    key = f"`{t.key}`" if t.key else None
    cols = ", ".join(t.used_key_parts) or "the indexed columns"
    at = t.access_type
    if at == "ALL":
        text = f"Reads every row of {name} (about {_fmt(rows)} rows)"
        if t.attached_condition:
            text += f", checking each row against {t.attached_condition}"
        if t.est_filtered_pct is not None and rows:
            text += f". The optimizer expects about {_fmt(rows * t.est_filtered_pct / 100)} rows to pass"
    elif at == "index":
        text = (
            f"Reads the whole index {key} of {name} (about {_fmt(rows)} entries) without touching the table rows"
            if t.covering_index else
            f"Reads every entry of index {key} on {name} (about {_fmt(rows)} entries) and fetches the matching rows"
        )
    elif at == "range":
        text = f"Uses index {key} to read only the matching range of rows from {name} (about {_fmt(rows)} rows)"
    elif at in ("ref", "ref_or_null"):
        text = f"Looks up rows in {name} through index {key} on ({cols}); about {_fmt(rows)} matching rows are expected per lookup"
    elif at == "eq_ref":
        text = f"Finds at most one row in {name} per lookup using index {key} on ({cols})"
    elif at in ("const", "system"):
        text = f"Reads a single row from {name} using {key or 'a constant lookup'} before the rest of the query runs"
    elif at == "index_merge":
        text = f"Combines several indexes of {name} ({', '.join(t.possible_keys) or 'multiple indexes'}) to find matching rows"
    else:
        text = f"Accesses {name} using access type {at}"
    if t.join_buffer:
        text += f". No usable index serves this join, so MySQL buffers rows in memory ({t.join_buffer})"
    if t.index_condition_pushdown:
        text += ". Part of the condition is checked inside the index to skip rows early"
    if (t.est_loops or 1) > 1:
        text = f"For each of the ~{_fmt(t.est_loops)} rows produced so far: " + text[0].lower() + text[1:]
    return text + "."


def explain_in_english(parsed: dict, nodes: list[PlanNode]) -> list[ExplainStep]:
    steps = [t for t in parsed["tables"]]
    out: list[ExplainStep] = []
    for msg in parsed["messages"]:
        out.append(ExplainStep(step=len(out) + 1, text=f"MySQL reports: {msg}."))
    for t in steps:
        out.append(ExplainStep(step=len(out) + 1, text=_describe(t)))
    for op in parsed["ops"]:
        if op["type"] == "grouping_operation":
            how = "using a temporary table" if op.get("using_temporary_table") else "using an index or a sort"
            out.append(ExplainStep(step=len(out) + 1, text=f"Groups the rows (GROUP BY) {how}."))
        elif op["type"] == "duplicates_removal":
            out.append(ExplainStep(step=len(out) + 1, text="Removes duplicate rows (DISTINCT)" + (" using a temporary table." if op.get("using_temporary_table") else ".")))
        elif op["type"] == "ordering_operation":
            out.append(ExplainStep(
                step=len(out) + 1,
                text="Sorts the result with a filesort because no index gives the requested order." if _has_sort(parsed, nodes)
                else "Returns rows already in the requested order by reading an index, so no extra sort is needed.",
            ))
        elif op["type"] == "union_result":
            out.append(ExplainStep(step=len(out) + 1, text="Combines the results of the UNION branches."))
    for sq in parsed["subqueries"]:
        if sq["optimized_away"]:
            out.append(ExplainStep(step=len(out) + 1, text="A subquery was resolved at optimization time and is not run per row."))
        elif sq["dependent"]:
            out.append(ExplainStep(step=len(out) + 1, text="A correlated subquery is evaluated for each row of the outer query."))
        else:
            out.append(ExplainStep(step=len(out) + 1, text="An uncorrelated subquery is evaluated once and its result reused."))
    return out
