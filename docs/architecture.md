# QueryLens – Architecture

This describes the system as built. The original Phase 1 design is kept in spirit; where the build differs from it (some
endpoint and file names, the metadata columns added later) this document follows the code.

## 1. Components

```
React SPA (Vite)  ──HTTP/JSON──>  FastAPI  ──SQLAlchemy──>  Target MySQL (the database being analyzed)
 pages, React Flow,                routes → services          ├─ EXPLAIN / EXPLAIN ANALYZE / read-only SELECT
 Recharts, plain CSS               analyzers / optimizers     └─ CREATE INDEX / DROP INDEX (Index Simulator only)
                                   └──SQLAlchemy──>           QueryLens metadata MySQL (`querylens_meta`)
                                                              └─ history, recommendations, metrics, settings
```

Two separate database connections:

| Connection | Purpose | Credentials |
|---|---|---|
| Target database | The database being analyzed | Typed in the UI. Held **server-side only**, in memory, in a session store keyed by an opaque token sent as the `X-Session-Token` header. Never returned by any API, never written to disk. |
| Metadata database | QueryLens' own tables | `backend/.env` (`META_DB_*`), account `querylens_app` with rights on `querylens_meta` only. |

The metadata account cannot read the target data, and the target account cannot touch the metadata. The target account
needs only `SELECT` and `INDEX`.

## 2. Request flow

Paths are under `/api`. The browser page for each step is in parentheses; the full list is generated at `/docs`.

1. `POST /connections/test | connect | disconnect`, `GET /connections/current` (Database Connection). A connection creates an
   engine and returns a token, never the password.
2. `GET /schema/databases | tables | tables/{table}` reads `information_schema` and the indexes (Database Connection).
3. `POST /query/parse` parses with SQLGlot and validates, without a connection (Query Editor, Analyze).
   `POST /query/execute` runs a validated `SELECT` (Query Editor, Execute). `GET /query/limits` returns the timeout and row cap.
4. `POST /analyze/plan` runs `EXPLAIN`; `POST /analyze/explain-analyze` runs `EXPLAIN ANALYZE` (Query Analysis, Execution Plan).
5. `POST /recommendations/indexes` and `POST /optimizations/analyze` produce index recommendations and rewrite suggestions.
   `POST /recommendations/{id}/decision` records approve, reject or reset. `POST /optimizations/{id}/verify` compares the
   results of a rewrite with the original (Recommendations).
6. `GET /benchmarks/candidates`, `POST /benchmarks/run`, `GET /benchmarks`, `GET /benchmarks/{id}` (Performance Comparison).
7. `GET /simulator/candidates | preview`, `POST /simulator/run | drop` (Index Impact Simulator).
8. `GET /history`, `/history/filters`, `/history/{id}`, `/dashboard`, `/slow-queries`, `PUT /slow-queries/threshold`
   read and update the saved data (Query History, Dashboard, Slow Queries).
9. `GET /health` (System Status).

Routes that touch the target database require a connection and answer `401` without one. The remaining routes read QueryLens'
own saved data, parse text, or open a connection. This split is pinned by a test.

## 3. Backend modules (`backend/app/`)

| Package | Files | Responsibility |
|---|---|---|
| `routes/` | `connections`, `schema`, `query`, `analyze`, `recommendations`, `optimizations`, `benchmarks`, `history`, `slow_queries`, `simulator`, `health`, `deps` | Thin routers. They turn service errors into HTTP answers: 400 for something the user can fix, 404 not found, 409 for a gate or confirmation, 502 for a lost database connection. `deps.require_session` enforces the connection. |
| `schemas/` | one module per area | Pydantic request and response models. |
| `database/` | `config`, `meta`, `session_store` | Environment settings, the metadata engine, the in-memory target sessions. |
| `analyzers/` | `sql_parser`, `validator`, `plan_analyzer` | SQLGlot parsing, the SELECT-only validator, normalizing `EXPLAIN` output into a node tree with findings. |
| `optimizers/` | `rewrite_rules`, `advisories`, `index_candidates`, `index_stats`, `index_recommender`, `slow_causes` | The rule-based suggestions, listed in section 6. |
| `services/` | `query_executor`, `plan_service`, `optimization_service`, `recommendation_service`, `benchmark_service`, `benchmark_stats`, `simulator_service`, `index_ddl`, `history_store`, `history_service`, `dashboard_service`, `slow_query_service`, `settings_service`, `connection_service`, `schema_service`, and the stores for optimizations, recommendations and benchmarks | Everything that talks to a database or measures. |

## 4. Safety design

- **Validator** (`analyzers/validator.py`, on the SQLGlot syntax tree, not on text): exactly one statement; the root must
  be a `SELECT` (or a set operation of selects); `SELECT ... INTO`, locking clauses and `/*! ... */` executable comments
  are refused, as are `SLEEP`, `BENCHMARK`, `LOAD_FILE` and the lock and replication-wait functions. A failure stops the
  request before MySQL sees it.
- **Execution limits** (`services/query_executor.py`): every user query runs on a connection prepared with `USE <db>`, a
  server-side `max_execution_time` (10 s by default, `QUERY_TIMEOUT_SECONDS`), a `sql_select_limit` row cap
  (`MAX_RESULT_ROWS`, 1,000 by default) and `START TRANSACTION READ ONLY`. A read-only transaction cannot run DDL or
  write. The settings are reset, and the connection discarded if the reset fails, before it returns to the pool.
- **`EXPLAIN ANALYZE` gate:** a plain `EXPLAIN` runs first. If the estimated rows exceed the `explain_analyze_row_limit`
  setting (default 200,000), the run needs an explicit confirmation. It needs MySQL 8.0.18 or later, checked at connect.
- **Rewrites never run unchecked:** a rewrite is shown only after `EXPLAIN` accepts it; comparing and benchmarking run both
  queries under the same read-only limits, after a confirmation.
- **The single DDL path** (`services/index_ddl.py`) is the only code in the project that changes a database structure,
  and only the Index Impact Simulator uses it:
  - Two exact statement shapes are allowed, matched by strict regular expressions on identifiers of the form
    `[A-Za-z0-9_$]{1,64}`:
    `CREATE INDEX` with up to 16 columns and `ALGORITHM=INPLACE LOCK=NONE`, and `DROP INDEX` with the same options.
    Anything else, including newlines, `;` and `PRIMARY`, is refused.
  - The browser never sends SQL. The statement is rebuilt on the server from the stored recommendation, and refused if
    it does not match what was stored.
  - It runs on its own short-lived connection, not the read-only one.
  - Before any change: the recommendation must be approved; the table and columns must exist; no index with the same
    name or the same leading columns may exist; the table must be InnoDB and at most 5,000,000 estimated rows; the query
    must run and be measurable; and the request must carry `confirm: true`. Any failure leaves the database untouched.
  - `ALGORITHM=INPLACE LOCK=NONE` means MySQL refuses rather than blocking writes, if it cannot build the index online.
  - If something fails after the index exists, it stays, the answer says whether it exists, and nothing is dropped
    automatically. One simulation or drop runs at a time.
- **No password storage:** `database_connections` holds host, port, user and database only. Tests check that the password
  appears in no response and no saved row.
- **Identifiers are never concatenated from user input** in the paths that run user SQL; user text goes to MySQL only as the
  validated `SELECT` itself.

## 5. Measurement honesty

The UI keeps four numbers separate (estimated cost, estimated rows, actual time, actual rows) and labels each.

**Benchmark** (`services/benchmark_service.py`, `benchmark_stats.py`): one discarded warm-up per query, then 3 to 20 measured
runs (default 5), alternating between the two queries so caching affects both equally. The whole run stops after 60 s; the
result then states how many runs it used. Times are wall-clock milliseconds including fetching every row. A timed-out run is
saved as a lower bound and excluded from averages.

**Verdict:** the means are compared with the standard error of the difference. A change is reported only when it exceeds
**2.5 standard errors and at least 5%** of the original average; the verdict is then `faster` or `slower`. A smaller or
noisy change is `no_clear_difference`; too few usable runs is `insufficient_data`. The explanation always states the
direction in words ("faster", "SLOWER", "No improvement can be claimed").

**Equivalence:** both queries are fetched (up to 20,000 rows each). They must return the same columns and the same rows as a
multiset. If the query has an `ORDER BY`, the row order is also compared and reported; a different order is noted (it is only
expected when the sort has ties) and is not treated as a mismatch. Without `ORDER BY`, order is not compared. A match is
labelled "same results on today's data", never "proven". If either query hits the time limit or a result is larger than the
cap, the answer is `INCONCLUSIVE` and nothing is marked verified or approved.

**Index simulation** uses the same verdict rules on a before and an after measurement of the same query. It refuses a speed
claim when the row counts or results differ. Its caveats always state that write cost and disk space were not measured and
that before and after are not interleaved.

**A worked example.** The first real rewrite benchmark in this project measured 30.8 ms for the original and 156 ms for the
rewrite. The verdict was **Slower**, it is shown as Slower everywhere, and it remains in the history. QueryLens exists to
tell you that, not to flatter a suggestion.

## 6. The rules

**Rewrite rules** (`optimizers/rewrite_rules.py`): `REWRITE_SELECT_STAR`, `REWRITE_YEAR`, `REWRITE_DATE`,
`REWRITE_ARITHMETIC`, `REWRITE_CASE`, `REWRITE_OR_TO_IN`, `REWRITE_HAVING_TO_WHERE`, `REWRITE_CORRELATED_SUBQUERY`.

**Advisories** (warnings only, `optimizers/advisories.py`): `ADVICE_LEADING_WILDCARD`, `ADVICE_NOT_IN_SUBQUERY`,
`ADVICE_UNION_DISTINCT`, `ADVICE_LARGE_OFFSET`, `ADVICE_CARTESIAN_JOIN`, `ADVICE_JOIN_EXPRESSION`,
`ADVICE_JOIN_TYPE_MISMATCH`, `ADVICE_JOIN_NEEDS_INDEX`, `ADVICE_SCAN_NEEDS_INDEX`.

**Index rules** (`optimizers/index_candidates.py`, `index_recommender.py`): `INDEX_FILTER`, `INDEX_JOIN`, `INDEX_GROUP`,
`INDEX_ORDER`, `INDEX_COMPOSITE`. Candidates are skipped, with a stated reason, when a table has under 1,000 rows, when an
existing index already starts with the same columns, when the condition matches more than 20% of the table, when an
`ORDER BY` has no `LIMIT`, when a `GROUP BY` shows no temporary table or sort in the plan, and in a few other cases. Selectivity
comes from read-only `COUNT` queries.

**Slow-query causes** (`optimizers/slow_causes.py`): `TIMED_OUT`, `FULL_TABLE_SCAN`, `NO_INDEX`, `LARGE_ESTIMATE`,
`SELECT_STAR`, `FUNCTION_ON_COLUMN`, `LEADING_WILDCARD`, `OR_CONDITIONS`, `CORRELATED_SUBQUERY`, `ORDER_WITHOUT_LIMIT`,
`MANY_JOINS`. They are possibilities from the saved plan and text, not a diagnosis.

## 7. Metadata schema

Created by `database/schema.sql` through `backend/scripts/init_meta.py`, which can be run again at any time: tables use
`CREATE TABLE IF NOT EXISTS`, and columns added after the first version are added only if missing.

| Table | Holds |
|---|---|
| `database_connections` | host, port, user, database, timestamps. **No password.** |
| `query_history` | each analyzed query: text, hash, statement type and kind, parse, tables and plan JSON, estimated cost and rows, the latest actual time with its **source** (`RUN`, `EXPLAIN_ANALYZE`, `BENCHMARK` or `TIMEOUT`) and when it was measured, whether an index was used or a full scan happened. |
| `optimization_history` | one row per suggestion: kind (`INDEX` or `REWRITE`), rule code, original and suggested SQL, explanation, drawbacks, `equivalence` (`NOT_CHECKED`, `VERIFIED`, `MISMATCH`), `status` (`PROPOSED`, `APPROVED`, `REJECTED`, `APPLIED`) and a JSON details column. |
| `performance_metrics` | one row per benchmark or index simulation: runs, average, median and standard deviation for each side, rows, whether an index was used, both plans, the improvement and a JSON details column (kind, index name and statement, same-results check, verdict facts). For an index simulation "original" is the query before the index and "optimized" is after. |
| `app_settings` | `slow_threshold_ms` (500), `benchmark_runs` (5), `explain_analyze_row_limit` (200000). |

`APPLIED` means QueryLens created the index; only such an index can be dropped from the simulator, which sets the status back to
`APPROVED` and keeps the saved measurement. A `users` table is intentionally absent: QueryLens is a single-user local tool and
has no login.

## 8. Frontend

React 18 with Vite, React Router, plain CSS in `frontend/src/styles/`, React Flow for the plan diagram, Recharts for the
charts and CodeMirror for the SQL editor. `frontend/src/services/api.js` is the only place that calls the backend. Pages are
in `src/pages`, shared pieces in `src/components`, small pure helpers in `src/utils`, and the connection and plan hooks in
`src/hooks`. Per-tab state (the SQL text, the chosen database, the last plan and recommendations) is kept in
`sessionStorage` through `usePersistentState`; only the session token and this convenience state live in the browser, never
a password.

## 9. Dependencies

Backend (`backend/requirements.txt`): `fastapi`, `uvicorn[standard]`, `sqlalchemy>=2`, `pymysql`, `cryptography` (required for
MySQL 8's `caching_sha2_password`), `sqlglot`, `pydantic>=2`, `python-dotenv`, and for tests `pytest`, `httpx` and `pytest-cov`.

Frontend (`frontend/package.json`): `react`, `react-dom`, `react-router-dom`, `reactflow`, `recharts`, `@uiw/react-codemirror`
with `@codemirror/lang-sql`, `@codemirror/state` and `@codemirror/view`; for development `vite`, `@vitejs/plugin-react`,
`vitest`, `jsdom` and `@testing-library/react`.

No AI service, no external API, and no CSS framework (no Tailwind, Bootstrap or Material UI) is used.

## 10. Folder structure

```
sql_query_optimize/
├── backend/        app/{routes,schemas,database,analyzers,optimizers,services}, main.py
│                   tests/, scripts/{init_meta.py, diagnose_rewrite_timing.py}, requirements.txt, .env.example
├── frontend/       src/{pages,components,hooks,services,utils,styles}, App.jsx, main.jsx, vite.config.js
├── database/       setup_mysql_users.sql, schema.sql, sample_data.sql, demonstration_queries.sql,
│                   verify_demo.sql, restore_dev_privileges.sql
├── docs/           this file, installation.md, user-guide.md, sample-queries.md, testing.md,
│                   phase13-test-report.md, known-limitations.md
└── README.md
```
