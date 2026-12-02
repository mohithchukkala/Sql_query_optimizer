"""Read-only check of how long a saved rewrite's two queries take on the real demo data, under the app's time limit.

    .venv\\Scripts\\python.exe scripts\\diagnose_rewrite_timing.py --optimization-id 229

Only SELECT and EXPLAIN run (each statement is checked by QueryLens's own validator first), inside a READ ONLY
transaction, with the same QUERY_TIMEOUT_SECONDS the app uses. The limit is never raised. The database password
is requested at the prompt and is not stored or printed.
"""
import argparse
import getpass
import sys
import time
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pymysql  # noqa: E402
import sqlglot  # noqa: E402

from app.analyzers.validator import validate_sql  # noqa: E402
from app.database.config import settings  # noqa: E402
from app.services import optimization_store  # noqa: E402


def run_one(cur, sql: str, limit_s: int):
    start = time.perf_counter()
    try:
        cur.execute(sql)
        rows = cur.fetchall()
    except pymysql.err.OperationalError as exc:
        if exc.args and exc.args[0] in (3024, 1317):
            return None, time.perf_counter() - start
        raise
    return rows, time.perf_counter() - start


def narrowed(sql: str, condition: str) -> str:
    return sqlglot.parse_one(sql, read="mysql").where(condition).sql(dialect="mysql")


def ladder(cur, row, template: str, steps: list[int], limit_s: int) -> None:
    print(f"{'k':>8} {'original':>14} {'rewrite':>10} {'rows':>7}  same rows?")
    for k in steps:
        cond = template.format(k=k)
        a_sql, b_sql = narrowed(row["original_sql"], cond), narrowed(row["suggested_sql"], cond)
        for label, sql in (("original", a_sql), ("rewrite", b_sql)):
            if not validate_sql(sql)[1].executable:
                sys.exit(f"{label} slice is not a read-only SELECT; refusing to run it.")
        a, ta = run_one(cur, a_sql, limit_s)
        if a is None:
            print(f"{k:>8} {'> ' + str(limit_s) + 's (stopped)':>14}   -> too big for the limit; use a smaller k")
            return
        b, tb = run_one(cur, b_sql, limit_s)
        same = b is not None and Counter(map(tuple, a)) == Counter(map(tuple, b))
        print(f"{k:>8} {ta:>13.2f}s {tb:>9.2f}s {len(a):>7,}  {same}")
        print(f"         query: {a_sql.replace(chr(10), ' ')[-110:]}")


def main(argv=None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--optimization-id", type=int, required=True)
    ap.add_argument("--user", default="querylens_dev")
    ap.add_argument("--host", default="localhost")
    ap.add_argument("--port", type=int, default=3306)
    ap.add_argument("--narrow", help="extra condition with {k}, e.g. \"s.student_id <= {k}\"")
    ap.add_argument("--steps", default="", help="comma-separated values for {k}")
    args = ap.parse_args(argv)
    if bool(args.narrow) != bool(args.steps):
        ap.error("--narrow and --steps must be used together")
    if args.narrow and "{k}" not in args.narrow:
        ap.error('--narrow must contain {k}, e.g. "s.student_id <= {k}"')
    try:
        steps = [int(x) for x in args.steps.split(",")] if args.steps else []
    except ValueError:
        ap.error("--steps must be comma-separated whole numbers, e.g. 100,300,1000")

    row = optimization_store.load_rewrite(args.optimization_id)
    limit_s = settings.query_timeout_seconds
    queries = [("ORIGINAL", row["original_sql"]), ("REWRITE", row["suggested_sql"])]
    for label, sql in queries:
        if not validate_sql(sql)[1].executable:
            sys.exit(f"{label} is not a read-only SELECT; refusing to run it.")

    password = getpass.getpass(f"MySQL password for {args.user}: ")
    conn = pymysql.connect(host=args.host, port=args.port, user=args.user, password=password,
                           database=row["database_name"], connect_timeout=5)
    cur = conn.cursor()
    cur.execute(f"SET SESSION max_execution_time = {int(limit_s) * 1000}")
    cur.execute("START TRANSACTION READ ONLY")
    print(f"database: {row['database_name']}   time limit: {limit_s}s   rewrite #{args.optimization_id}\n")

    if args.narrow:
        ladder(cur, row, args.narrow, steps, limit_s)
        cur.execute("ROLLBACK")
        conn.close()
        return

    results = {}
    for label, sql in queries:
        print(f"--- {label}\n{sql}\n")
        cur.execute("EXPLAIN FORMAT=TREE " + sql.strip().rstrip(";"))
        for (line,) in cur.fetchall():
            print("   plan:", line.replace("\n", "\n         "))
        rows, secs = run_one(cur, sql.strip().rstrip(";"), limit_s)
        if rows is None:
            print(f"\n   RESULT: did NOT finish within {limit_s}s (stopped after {secs:.1f}s)\n")
        else:
            results[label] = rows
            print(f"\n   RESULT: finished in {secs:.2f}s, {len(rows):,} rows\n")
    if len(results) == 2:
        same = Counter(map(tuple, results["ORIGINAL"])) == Counter(map(tuple, results["REWRITE"]))
        print("Same rows (as multisets):", same)
    else:
        print("At least one query did not finish in time, so no comparison was possible (same as the app's 'inconclusive').")
    cur.execute("ROLLBACK")
    conn.close()


if __name__ == "__main__":
    main()
