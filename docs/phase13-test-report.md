# QueryLens test report (Phase 13)

Measured on 2026-11-03. This is the raw input for the testing section of the Phase 14 documentation.

## Results

| Suite | Tests | Result |
|---|---|---|
| Backend (pytest, real MySQL 8.0.46 for the data-dependent tests) | 609 | all pass |
| Frontend (Vitest, jsdom) | 246 | all pass |
| Production build (`npm run build`) | n/a | succeeds |

Backend line coverage over `backend/app`: **95%** (4,288 statements, 202 not run by any test), measured with `pytest-cov`.
Frontend coverage was not measured. There is no coverage plug-in installed; every page and component now has a test file.

## What Phase 13 added

| Area | New tests | What it proves |
|---|---|---|
| `tests/test_integration_flow.py` | 1 | One walk through the real API on real MySQL: connect, run, plan, recommend, approve, simulate (a real index is created), History, Dashboard and benchmark list agree, drop, decision returns to Approved and the measurement is kept. |
| `tests/test_safety_matrix.py` | 22 | Every route is classified as "needs a connection" or "open on purpose" (a new route fails until classified). The 14 session routes refuse without a token and with a fake token. 14 non-SELECT statements are refused on all 5 SQL-taking routes. The password is absent from responses, failed-login messages and every saved metadata row. The normal analysis flow sends no write statement to the connected database. |
| `tests/test_route_errors.py` | 36 | Every route turns a failure below it into the right status (400, 404, 409, 502) with no raw driver text. |
| `tests/test_query_values.py` | 20 | Every MySQL value type (decimal, date, time, bytes, ...) becomes valid JSON. Timeouts, permission errors and other MySQL errors become plain messages. A database the user cannot see is refused. |
| Seven page test files (67 tests) | 67 | System Status, Database Connection, SQL Query Editor, Query Analysis, Execution Plan, Recommendations and Performance Comparison: empty, loading, error and 401 states, confirmation dialogs (nothing runs before Confirm, Cancel runs nothing), estimate-versus-measured labelling, and that a slower saved result stays labelled Slower. |

One of the new frontend tests was checked by mutation: removing the "connect first" guard from the SQL editor made its test fail, and restoring the guard made it pass again.

## Findings

No product bug was found by the new tests, so no source file under `backend/app` or `frontend/src` was changed in this phase. Three things worth knowing:

1. `PUT /api/slow-queries/threshold` and the History, Dashboard and Benchmark read routes need no connection. They read or change only QueryLens's own saved data, and the safety matrix records that as deliberate. Anyone who can reach the API port can change the slow-query threshold. That is acceptable for a local, single-user development tool and would need a login before any shared deployment.
2. `pytest-cov` was added to `backend/requirements.txt`, next to `pytest` and `httpx`, which already live there.
3. The test client prints a Starlette deprecation warning about `httpx`. It is harmless and does not affect results.

## Not tested

- No browser automation: the pages are tested in jsdom with the API mocked, and the real product was checked by hand in the browser at the end of each phase.
- The automated tests run on `querylens_meta` only. The least-privilege path (`querylens_dev` with INDEX only) against `querylens_demo` was checked by hand in Phase 12, not by an automated test.
- No load or concurrency testing beyond the simulator's one-operation-at-a-time lock.
- Not covered by any test (backend, 202 statements): mostly error branches in `simulator_service.py` (27), `optimization_service.py`, `rewrite_rules.py` and `connection_service.py`.
- Single-run timing noise still applies to every benchmark. A speed verdict is a measurement, not a guarantee.
