# Known limitations

QueryLens is a learning and analysis tool for a developer working on a development database. This page lists what it cannot
tell you, and the limits built into it. Each item says whether it is a **design limit** (deliberate) or a **measurement limit**
(something no tool of this kind can remove).

## Measurement

- **Timing noise (measurement).** A single run is affected by the server's cache, other load on the machine and the network.
  A benchmark reduces this with a warm-up and alternating runs, and refuses to call a difference real unless it is more than
  2.5 standard errors **and** at least 5% of the average. A small real improvement can therefore be reported as "no clear
  difference". More runs (up to 20) help; they do not remove the noise.
- **Wall-clock time includes fetching rows (design).** Times are measured from the client and include sending every row back.
  They are not the server's execution time alone. `EXPLAIN ANALYZE` time is MySQL's own, for one run.
- **Warm cache (measurement).** After the warm-up, the data is usually in MySQL's buffer pool. A query that is slow on a cold
  server may look fine here.
- **Estimates are estimates (measurement).** Estimated cost is the optimizer's relative score, not time. Estimated rows come
  from table statistics and can be far off, especially on skewed data or stale statistics.
- **Index simulation is weaker evidence than a rewrite benchmark (design).** Before and after cannot be interleaved, because
  the index either exists or not. The simulator also does **not** measure the cost of writes (every `INSERT`, `UPDATE` and
  `DELETE` must maintain the index) or the disk space the index uses. A faster read can still be a bad trade.
- **One query, one data set (measurement).** A result describes the query you gave, on the data as it is today. A different
  value in the `WHERE` clause can behave differently, and so can the same query after the data changes.
- **Equivalence is checked, not proven (design).** Comparing results shows that a rewrite returned the same rows on today's
  data. It is capped at 20,000 rows per query. If a result is larger, the comparison cannot be made in full and no
  equivalence is claimed.

## Scope

- **Rule-based, not AI (design).** Suggestions come from fixed rules, listed in [architecture.md](architecture.md). If no rule
  applies, QueryLens says so; it does not guess. It will miss improvements that need domain knowledge.
- **Eight rewrite rules (design).** Many valid optimizations (for example turning `IN (subquery)` into a join, or changing the
  schema) are not offered. Some are only given as warnings.
- **`SELECT` only (design).** QueryLens analyzes and runs one `SELECT` at a time. `INSERT`, `UPDATE`, `DELETE`, DDL, stored
  procedures, multiple statements, `SELECT ... INTO` and locking reads are refused. A query that uses `SLEEP`, `BENCHMARK`,
  `LOAD_FILE` or the lock functions is also refused.
- **MySQL 8 only (design).** It was built and tested against MySQL 8.0.46. `EXPLAIN ANALYZE` needs 8.0.18 or later. Other
  versions and other database systems (MariaDB, PostgreSQL) were not tested and are not supported.
- **The index simulator only builds B-tree indexes on InnoDB tables (design).** It does not create unique, full-text, spatial or
  prefix indexes, does not alter tables, and does not build an index on a table over 5,000,000 estimated rows or with more
  than 16 columns in the index. It cannot build an index that MySQL would have to build while blocking writes; it refuses
  instead.
- **Slow-query detection sees only what QueryLens saw (design).** It is not a server-wide slow log. A query that was only
  explained has no time and is not listed, and the times come from different measurements, which the page labels.
  Causes shown for a slow query are possibilities from the saved plan, not a diagnosis.

## Limits built in

| Limit | Value | Where it comes from |
|---|---|---|
| Time limit for every query QueryLens runs | 10 s | `QUERY_TIMEOUT_SECONDS` in `backend/.env` |
| Rows returned to the page | 1,000 | `MAX_RESULT_ROWS` in `backend/.env` |
| SQL length accepted | 20,000 characters | request validation |
| `EXPLAIN ANALYZE` asks for confirmation above | 200,000 estimated rows | `explain_analyze_row_limit` setting |
| Rows compared for equivalence or a same-results check | 20,000 per query | code constant |
| Benchmark runs | 3 to 20 measured, plus 1 warm-up each; 60 s in total | code constants |
| Index simulator: table size, index columns | 5,000,000 estimated rows, 16 columns | code constants |
| Slow-query threshold | 500 ms by default, 1 ms to 1 hour | `app_settings`, editable on the Slow Queries page |

The time limit is a safety feature. If a query hits it, narrow the query instead of raising the limit.

## Security

- **No login (design).** QueryLens is a single-user local tool. Its API has no authentication of its own. Routes that touch the
  target database need the session token you get by connecting, but the routes that read QueryLens' own saved data
  (History, Dashboard, Slow Queries, benchmark results) and the slow-query threshold setting do not. Anyone who can reach the
  API port can read them and change the threshold. Do not expose the backend to a network you do not control; a shared
  deployment would need a login first.
- **The password travels once.** It is sent from the browser to the QueryLens backend to open a connection, over plain HTTP on
  `localhost` in the development setup. Do not use it across an untrusted network without HTTPS in front.
- **Sessions are in server memory.** Restarting the backend drops every connection; you reconnect.
- **Use a development database.** The Index Impact Simulator creates a real index in the database you connect to when you
  confirm. The account used should have only `SELECT` and `INDEX`, as set up in [installation.md](installation.md).

## Tooling

- **Windows paths.** The commands in these documents are for Windows. On macOS or Linux the same steps apply with the
  platform's paths (`.venv/bin/python`, `source .venv/bin/activate`); that was not tested here.
- **The backend does not always reload.** After a code change restart it rather than trusting `--reload`.
- **Front-end bundle size.** The production build warns that some chunks exceed 500 kB. It is a notice about load time, not an error.
- **Tests do not run in a browser.** The pages are tested in jsdom with the API mocked; see [testing.md](testing.md).
