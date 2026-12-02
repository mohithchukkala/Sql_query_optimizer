# Testing

For the measured results of the last full run, see [phase13-test-report.md](phase13-test-report.md). This page explains how to
run the tests and what they cover.

## Run them

Backend (from the `backend` folder):

```
.venv\Scripts\python -m pytest -q
.venv\Scripts\python -m pytest -q --cov=app --cov-report=term-missing
```

Frontend (from the `frontend` folder):

```
npx vitest run
npm run build
```

The backend run takes roughly two minutes, because part of it builds and queries real tables. At the last full run
(2026-11-03) there were **609 backend tests** (95% line coverage) and **246 frontend tests**, all passing, and the production
build succeeded. Treat those figures as a snapshot, not a promise: re-run the commands to get today's.

## What the backend tests need

Most backend tests need a running MySQL and a filled-in `backend/.env` (see [installation.md](installation.md)); without
`META_DB_USER` set, most database tests are **skipped, not failed**. They use only the metadata database `querylens_meta`, never
your demo database:

- Each real-MySQL test file builds its own throwaway table (names start with `qlo_`, `qls_`, `qli_`, `qlh_` and similar) inside
  `querylens_meta`, and drops it at the end.
- `backend/tests/conftest.py` removes the history rows a run creates, so running the tests does not add queries to your saved
  history. Rows that existed before the run are left alone.
- The index tests create and drop **real indexes** on those throwaway tables. That is the point of them.

## Backend: what is covered

| File | Covers |
|---|---|
| `test_sql_parser`, `test_validator` | Parsing, and the rule that only one read-only `SELECT` passes, including injection-style inputs |
| `test_query_execution`, `test_query_values` | Timeouts, row caps, the read-only transaction, and how every MySQL value type and error reaches the browser |
| `test_plan_analyzer`, `test_plan_estimates` | Turning `EXPLAIN` output into the node tree, findings and estimates |
| `test_rewrite_rules`, `test_optimizations`, `test_advisories` | Every rewrite rule on real data, including awkward rows (NULLs, boundaries), and the result-equality check |
| `test_index_candidates`, `test_index_recommender`, `test_recommendations` | Index candidates, selectivity, recommendations and the approve, reject and reset flow |
| `test_benchmark_stats`, `test_benchmarks`, `test_equivalence_timeout` | The verdict statistics, benchmark runs and what happens when a query times out |
| `test_index_ddl`, `test_simulator`, `test_simulator_pure` | The only DDL path: allowed statement shapes, injection attempts, every gate that must issue no DDL, real create and drop, failure after creation |
| `test_history`, `test_slow_queries`, `test_slow_causes`, `test_dashboard` | Saved history, slow-query detection and causes, and the dashboard totals |
| `test_connections`, `test_health` | Connecting, sessions, and health |
| `test_route_errors` | Every route turns a failure below it into the right HTTP status without raw driver text |
| `test_safety_matrix` | Every route is classified; the routes that touch the database refuse without a connection; only `SELECT` is accepted on every SQL route; the password never appears in a response or saved row; the normal flow sends no write statement to the connected database |
| `test_integration_flow` | One walk through the whole product on real MySQL, from connecting to dropping an index |
| `test_diagnose_rewrite_timing` | The diagnostic script for a slow equivalence check |

## Frontend: what is covered

Vitest with jsdom and `@testing-library/react`, with the API mocked. Every page has a test file, plus the utilities and the
main components (plan graph and inspector, charts, recommendation and rewrite cards). They check empty, loading and error
states, that a confirmation dialog runs nothing until it is confirmed and that Cancel runs nothing, that estimates and
measurements are labelled differently, and that a slower result stays labelled Slower.

The charts are tested for the data they are given, not pixel by pixel.

## What the tests do not cover

- **No browser automation.** The real application was also checked by hand in the browser at the end of each phase.
- **The automated tests do not use `querylens_demo`.** The least-privilege path (a `SELECT, INDEX` account against the demo
  data) was checked by hand.
- **No load or concurrency testing** beyond the simulator's one-operation-at-a-time lock.
- **Frontend coverage is not measured.**
- **Timing results are not asserted.** Tests that benchmark never require a particular speed; they check that the verdict is
  honest for the numbers measured (some use crafted timings to force a "slower" or "no clear difference" case).

## When a test fails

1. Read the assertion message first: they say what was expected and what happened.
2. If database tests fail with a connection error, check `backend/.env` and that MySQL is running, then run
   `scripts\init_meta.py` again.
3. If a real-MySQL test fails after an interrupted run, a leftover throwaway table may exist in `querylens_meta`. The next run
   drops and rebuilds it at the start.
4. Do not weaken a test to make it pass; the safety tests in particular exist to fail when a protection is removed.
