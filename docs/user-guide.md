# User guide

This guide follows the sidebar from top to bottom, in the order you normally use the pages. Install and start QueryLens
first: [installation.md](installation.md). The queries named below are in [sample-queries.md](sample-queries.md).

## Read this first: estimated versus measured

QueryLens shows four kinds of number and keeps them apart on every page.

| Number | Where it comes from | How to read it |
|---|---|---|
| **Estimated cost** | The optimizer's own score | A relative score in "units". It is **never seconds** and cannot be compared across different queries as a time. |
| **Estimated rows** | The optimizer's guess from table statistics | An estimate. It can be far from the truth. |
| **Actual time (ms)** | A real run: the editor, `EXPLAIN ANALYZE`, or the average of a benchmark | Wall-clock time. A single run is affected by caching and other load on the machine. |
| **Actual rows** | A real run | What MySQL really read or returned. |

A page labelled **Estimate only: the query was not run** has not run your query at all. A page labelled **Measured: the
query was run** has.

## 1. System Status

The first page. It checks that the QueryLens API answers and that its own metadata database (`querylens_meta`) is reachable,
and shows that database's MySQL version. **Re-check** asks again. If it says it cannot reach the API, the backend is not
running; if the metadata database is unreachable it shows the reason MySQL gave.

## 2. Database Connection

Enter host, port, username, password and (optionally) a database, then:

- **Test connection** tries the details and throws the connection away.
- **Connect** opens a session. The password is used once, is **not kept in the page afterwards**, and is never returned by
  the server or saved. Only an opaque session token is stored in your browser tab.

After connecting you see the databases the account can read, the tables of one database (with estimated rows and data
and index sizes, which are the storage engine's estimates, not exact counts), and, when you click a table, its columns
and indexes. **Disconnect** forgets the session. If you reload the page, a live session is restored; a stale one is
dropped quietly.

A badge appears if the server is older than MySQL 8.0.18 and cannot run `EXPLAIN ANALYZE`.

## 3. SQL Query Editor

Write one `SELECT` and:

- **Analyze** parses it without running it: statement type, tables, filters, joins, grouping, ordering and subqueries,
  with the line and column of any syntax error.
- **Execute** (or **Ctrl+Enter**) validates it and runs it.

The editor refuses anything that is not a single, read-only `SELECT`. That includes `INSERT`, `UPDATE`, `DELETE`, DDL,
several statements at once, `SELECT ... INTO`, locking clauses such as `FOR UPDATE`, executable `/*! ... */` comments, and
functions that can hang the server or read its files (for example `SLEEP`, `BENCHMARK`, `LOAD_FILE`, `GET_LOCK`). The
reason is shown and nothing is sent to MySQL.

A query that passes runs in a read-only transaction with a **10-second** server-side timeout and a **1,000-row** cap. If
the result was cut, you are told. The time shown includes network transfer and fetching rows; it is not the optimizer's
cost.

The **Examples** menu loads the demonstration queries. The editor text and the chosen database are remembered for your
browser tab as you move between pages. The editor also suggests table and column names from the connected database.

## 4. Query Analysis

Takes the same SQL and shows how MySQL plans to run it.

- **Explain plan** runs `EXPLAIN`. The query itself is **not** executed.
- **Run EXPLAIN ANALYZE** runs the query once (read-only, time-limited) and adds measured time and rows. If MySQL
  estimates it would read more than **200,000 rows** (a setting), you are asked to confirm first.

The result shows the four numbers above, badges for what the plan does (index used or not, full table scan, full index
scan, filesort, temporary table, join buffer), a numbered plain-English explanation, a list of possible problems and good
signs with a severity, the table-access list in join order, and the raw MySQL output at the bottom. In the access table
the access type matters most: `ALL` is a full table scan, `index` a full index scan, `range` an index range, `ref` an
index lookup, `eq_ref` one row per lookup and `const` a single row.

The last plan is kept for your browser tab, so Query Analysis and Execution Plan always show the same real plan.

## 5. Execution Plan

The same plan drawn as a diagram. **Show plan** is an estimate; **Show plan with EXPLAIN ANALYZE** runs the query and
adds measured time and rows to each node. Click a node to see its details beside the diagram. Every node and number comes
from the real `EXPLAIN` output; nothing is drawn until MySQL returns a plan. If you edit the SQL after drawing, a warning
says the diagram belongs to the earlier query.

## 6. Recommendations

**Analyze query** looks for two kinds of help at once.

**SQL rewrites and advice.** Eight rewrite rules can propose a changed query: `SELECT *` to a column list, `YEAR()` and
`DATE()` on a column to a range, arithmetic moved away from a column, `LOWER()`/`UPPER()` removed around a
case-insensitive column, `OR` on one column to `IN`, `HAVING` to `WHERE`, and a correlated aggregate subquery to a join.
Other findings are **warnings** only (for example a leading-wildcard `LIKE`, `NOT IN` with a subquery, a large
`OFFSET`, a missing join condition, mismatched join column types, or a join or scan that has no usable index). A rewrite is
shown only after MySQL accepts it with `EXPLAIN`; rewrites it rejected are listed as discarded and never reach you.

**Index recommendations.** QueryLens finds the columns your filters, joins, `GROUP BY` and `ORDER BY` could use, measures
how selective they are with read-only `COUNT` queries, and checks the existing indexes. Each recommendation shows its
statement, the reason, the expected benefit and the drawbacks (write cost and disk space). Candidates it chose **not** to
recommend are listed with the reason, for example a table under 1,000 rows, an index that already covers the columns, or a
condition matching more than about 20% of the table.

For each suggestion you can:

- **Check equivalence** (rewrites): runs the original and the rewrite, each up to 20,000 rows, and compares the results. A
  match means "same results on today's data", **not** a proof for all data.
- **Approve**, **Reject** or **Reset decision**. Approving only records your decision in QueryLens. A dialog says so, and
  shows the exact statement. Your database is not modified. An approved index waits for the Index Impact Simulator.

If you change the SQL after analyzing, a warning says the results belong to the earlier query.

## 7. Performance Comparison

Measures an **approved and equivalence-verified rewrite** against the original query.

- It needs both conditions; the page says what is missing and links back to Recommendations.
- Choose 3 to 20 measured runs (default 5). Each query first runs one **warm-up** that is shown but not counted, then the
  measured runs **alternate** between the original and the rewrite so caching helps both equally. A whole benchmark stops
  after **60 seconds**, and the result says so if it ran fewer runs than planned.
- A confirmation dialog shows how many times each query will run before anything is started.

The verdict is one of **Faster**, **Slower**, **No clear difference** or **Insufficient data**. A difference counts only if
it is larger than the run-to-run noise (more than 2.5 standard errors) **and** at least 5% of the average. Anything
smaller is reported as no clear difference, never as an improvement. The page shows the headline figure, the caveats, a bar
chart of the average times, a line chart of every individual run, a chart of the rows involved, a table with the numbers
behind the graphs, and every earlier benchmark of this
rewrite. A slower result stays labelled Slower, and its history is kept.

## 8. Index Impact Simulator

This page **changes your database** when you ask it to. A banner at the top says so.

1. Approve an index recommendation first (page 6). Only approved indexes, and indexes QueryLens itself created, are listed.
2. Choose one. The **preview** reads `information_schema` and changes nothing. It shows the exact `CREATE INDEX` statement
   (it always ends in `ALGORITHM=INPLACE LOCK=NONE`), the table's size, its existing indexes, and anything that blocks the
   run (a name already in use, an existing index that already starts with the same columns, a missing table or column, a
   table that is not InnoDB, or a table over **5,000,000** estimated rows).
3. **Create index and measure** opens a dialog with the exact statement. **Cancel** does nothing.
4. After you confirm, QueryLens runs the query several times as a baseline (if the baseline fails, **no index is created**),
   creates the index, then measures the same query again.
5. The result shows the verdict (same rules as page 7), the plan before and after, and a **same results** badge. If the row
   counts or the results differ, the verdict is "insufficient data": no speed claim is made. A plan that did not change to
   use the new index is said plainly.
6. **Drop index** removes an index QueryLens created, after its own confirmation. The recommendation goes back to Approved
   and the measurement stays. If someone already removed the index, the button becomes **Reset status**, which changes
   only QueryLens' record.

Things to know: only one simulation or drop runs at a time; if something fails after the index was created, the index is
**left in place**, you are told so, and you can drop it; QueryLens never drops an index by itself. The simulator does **not**
measure the cost of writes or the disk space the index takes. The before and after runs are not interleaved, so the
verdict is weaker evidence than a rewrite benchmark.

## 9. Query History

Every query you explained, ran or benchmarked is saved with its plan facts. Filter by text, query type, database,
whether it has a measured time, and a minimum or maximum time. Open an entry to see the parsed structure, its tables, its
optimizations with their decisions, and their benchmark and simulation results. From there you can open the query again in
the editor or go straight to a saved simulation.

## 10. Slow Queries

A query is **slow** when its latest measured time is above the threshold (default **500 ms**; change it on this page). The
list shows the time, **where the time came from** (a run, `EXPLAIN ANALYZE`, or a benchmark average, which are not
directly comparable), how many times over the threshold it is, and possible causes. A query stopped by the time limit is
shown as "at least N ms". A query that was only explained has no time and is never listed. The causes (such as a full
table scan, a function on a filtered column, a correlated subquery or a sort without a limit) come from the saved plan and
the query text. They are possibilities, not a diagnosis of the actual run.

## 11. Dashboard

Totals across everything saved, optionally for one database: queries analyzed and timed, the average and maximum time,
the number of slow queries, recommendations by kind and status, and how many were benchmarked. A rewrite or index counts as
**successful** only when its latest result was clearly **Faster**. One graph compares the average times of each
benchmarked rewrite and simulated index; another counts saved queries by index usage. A recent-analyses table and a note
on how each number is calculated complete the page.
