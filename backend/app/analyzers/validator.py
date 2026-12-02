"""Decides whether a statement may be executed by QueryLens.

The check runs on the SQLGlot syntax tree, not on the raw text, so comments, casing and
whitespace tricks cannot hide a forbidden construct. Only a single read-only SELECT passes.
"""
import re

from sqlglot import exp

from app.analyzers.sql_parser import ParseOutcome, func_name, parse_sql, statement_type
from app.schemas.query import Validation

# Functions that can hang the server, read server files, or take locks.
FORBIDDEN_FUNCTIONS = {
    "SLEEP", "BENCHMARK", "LOAD_FILE", "GET_LOCK", "RELEASE_LOCK", "RELEASE_ALL_LOCKS",
    "IS_FREE_LOCK", "IS_USED_LOCK", "MASTER_POS_WAIT", "SOURCE_POS_WAIT", "WAIT_FOR_EXECUTED_GTID_SET",
}

# MySQL runs the contents of /*! ... */ as SQL, so SQLGlot would treat it as a comment.
_EXECUTABLE_COMMENT = re.compile(r"/\*[!M]")


def validate_outcome(sql: str, outcome: ParseOutcome) -> Validation:
    problems: list[str] = []
    warnings: list[str] = []

    if outcome.errors:
        return Validation(executable=False, problems=["Fix the syntax errors before running the query."], warnings=[])

    if _EXECUTABLE_COMMENT.search(sql):
        problems.append("Executable comments (/*! ... */) are not allowed.")

    if len(outcome.statements) > 1:
        problems.append(f"Only one statement can be run at a time ({len(outcome.statements)} found).")

    stmt = outcome.statements[0]
    kind = statement_type(stmt)
    if not isinstance(stmt, (exp.Select, exp.SetOperation)):
        hint = ""
        if kind in {"EXPLAIN/DESCRIBE"}:
            hint = " QueryLens runs EXPLAIN for you in the plan analyzer."
        problems.append(f"Only read-only SELECT statements are allowed. Detected: {kind}.{hint}")
        return Validation(executable=False, problems=problems, warnings=warnings)

    for node in stmt.walk():
        if isinstance(node, exp.Into):
            problems.append("SELECT ... INTO is not allowed.")
        elif isinstance(node, exp.Lock):
            problems.append("Locking clauses (FOR UPDATE / LOCK IN SHARE MODE) are not allowed.")
        elif isinstance(node, exp.Func):
            name = func_name(node)
            if name in FORBIDDEN_FUNCTIONS:
                problems.append(f"Function {name}() is not allowed.")
    problems = list(dict.fromkeys(problems))

    first = stmt if isinstance(stmt, exp.Select) else stmt.find(exp.Select)
    if first is not None and first.args.get("limit") is None:
        warnings.append("No LIMIT clause: results are capped by QueryLens' row limit.")

    return Validation(executable=not problems, problems=problems, warnings=warnings)


def validate_sql(sql: str) -> tuple[ParseOutcome, Validation]:
    outcome = parse_sql(sql)
    return outcome, validate_outcome(sql, outcome)
