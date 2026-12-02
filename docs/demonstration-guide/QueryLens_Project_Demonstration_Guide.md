# QueryLens: Project Demonstration Guide

**QueryLens: SQL Query Performance Analyzer and Optimization System** (B.Tech DBMS project)

A step-by-step guide for demonstrating the whole project to a professor, from starting the servers to explaining every major feature.

Prepared on 2026-11-03 from the repository in `C:\Users\admin\OneDrive\Desktop\sql_query_optimize`. The repository (code, tests, README and the documents in `docs/`) is the source of truth. Nothing in this guide was added to the application: no code, database data, permissions, passwords or timeouts were changed while preparing it.

---

## How to use this guide

Read Sections 1 to 3 the day before. During the demonstration, keep Section 4 (the walkthrough) open on a second screen or printed, with Section 5 (the queries) next to it. Section 9 (troubleshooting) is your safety net, and Section 10 has the words to say.

### What "verified" means here

Every statement in this guide is marked or can be traced to one of these sources:

| Tag | Meaning |
|---|---|
| **Verified** | I ran or opened it myself while preparing this guide (details in the box below). |
| **From the repository** | Taken from the code or the project's own documents (README, `docs/*.md`, source files). Accurate as of the code I read, but I did not run it in a browser. |
| **Not verified** | I could not check it, or it depends on your machine and data. It is labelled where it appears. |

> **Verification box (2026-11-03)**
>
> **Verified by running it:**
> - The backend starts with the documented command, prints "Application startup complete", and `GET /api/health` returns `api: up` and `metadata_db: ok` (MySQL 8.0.46 on this PC). `GET /docs` and `GET /api/query/limits` answer (`timeout_seconds: 10`, `max_rows: 1000`).
> - The frontend starts with `npm run dev` on `http://localhost:5173/`, and its `/api` proxy reaches the backend.
> - The MySQL Windows service `MySQL80` is present and Running on this PC.
> - Backend tests: `pytest --collect-only` found **609** tests.
> - Frontend tests: `npx vitest run` gave **246 passed in 22 files**, 0 failed.
> - Production build: `npx vite build` **succeeded** (written to a temporary folder so your `frontend/dist` was not touched). It printed the usual "chunks larger than 500 kB" notice.
> - The rewrite rules (`REWRITE_YEAR`, `REWRITE_SELECT_STAR`, `REWRITE_OR_TO_IN`, `REWRITE_HAVING_TO_WHERE`, `REWRITE_CORRELATED_SUBQUERY`, `REWRITE_CASE`) and the `ADVICE_LEADING_WILDCARD` advice fire on the demonstration queries in Section 5, using the project's own code and a table description copied from `database/sample_data.sql`. No database was used for this check, and the real app additionally checks each rewrite with `EXPLAIN` before showing it.
>
> **Not verified (and why):**
> - The backend test results (all passing) and the **95% coverage** figure. They are from `docs/phase13-test-report.md` (2026-11-03). I did not run the full backend suite because it creates and drops throwaway tables inside `querylens_meta`, and I was asked not to change database data. Run it yourself (Section 11) if you want to quote a fresh result.
> - Anything that needs the `querylens_dev` password: the demo data itself, every page that talks to `querylens_demo`, and all timings. I did not and will not handle that password.
> - What each page looks like in the browser. The page names, buttons and messages below were read from the page source code, so wording should match, but check each page once before the demonstration.
> - No row counts, execution times or benchmark verdicts for the demo queries appear in this guide. They depend on your machine.

### Callout key

> **Say:** a sentence you can say to the professor in your own words.

> **Fallback:** what to do if the screen does not match.

> **Question:** a likely question and a short answer.

---

## Table of contents

1. Project overview
2. Starting the complete project
3. Demo preparation
4. Full professor demonstration walkthrough
5. Query examples
6. Explaining the results and terminology
7. Every implemented phase
8. Final dashboard demonstration
9. Troubleshooting and safe fallback plan
10. Final presentation script
11. Verification checklist
12. Summary of files and unverified items

---

# 1. Project overview

## 1.1 What QueryLens is

QueryLens is a web tool that helps you understand **why a MySQL query is slow** and whether a suggested change **really makes it faster**. You connect it to a development database, type or paste one `SELECT` query, and QueryLens will:

1. Check that the query is safe to run (one read-only `SELECT`).
2. Run it, or ask MySQL for its **execution plan** (how MySQL intends to run it).
3. Explain the plan in plain English and point out likely problems (for example a full table scan).
4. Suggest **rewrites** of the SQL and **indexes** to add, each with reasons and drawbacks.
5. Let you approve or reject each suggestion.
6. **Measure** an approved rewrite or index with real repeated runs and report an honest verdict: Faster, Slower, No clear difference, or Not enough data.
7. Remember everything in a history, show slow queries, and summarize it all on a dashboard.

It is a B.Tech DBMS project. It uses **no AI and no outside service**. Every suggestion comes from fixed rules applied to the parsed query, the real `EXPLAIN` output and real table statistics. *(From the repository: README.md.)*

## 1.2 Why query performance matters

A slow query makes a page or a report wait. On a table with hundreds of thousands of rows, the difference between "MySQL reads every row" and "MySQL jumps straight to the right rows using an index" can be the difference between a fraction of a second and many seconds. Slow queries also use more CPU and disk, so they slow down every other user of the database. Finding the cause usually needs a developer who can read execution plans, which is what QueryLens helps beginners do.

> **Say:** "A database can answer the same question in many ways. QueryLens shows which way MySQL chose, tells me what looks wasteful, and then measures whether a change really helps instead of just guessing."

## 1.3 Objectives and major capabilities

| Capability | Where in the application |
|---|---|
| Connect safely to MySQL and browse tables, columns and indexes | Database Connection |
| Write and run a single read-only `SELECT` with safety limits | SQL Query Editor |
| Explain how MySQL will run the query, with or without actually running it | Query Analysis |
| Draw the plan as a diagram | Execution Plan |
| Rule-based rewrite suggestions, warnings and index recommendations | Recommendations |
| Check that a rewrite returns the same rows (equivalence) | Recommendations |
| Approve or reject suggestions | Recommendations |
| Benchmark an approved rewrite against the original | Performance Comparison |
| Build a real index after confirmation, measure before and after, and drop it | Index Simulator |
| Remember every analyzed query | Query History |
| Find slow queries, choose the threshold, analyze again, re-measure | Slow Queries |
| Totals, graphs and benchmark outcomes | Dashboard |
| Check that the API and the metadata database are reachable | System Status |

## 1.4 Technology stack (from the repository)

| Layer | Technology |
|---|---|
| Frontend | React 18 with Vite, React Router, plain CSS (no Tailwind, Bootstrap or Material UI), React Flow (plan diagram), Recharts (charts), CodeMirror (SQL editor) |
| Backend | Python 3.12, FastAPI with Uvicorn, SQLAlchemy 2 with PyMySQL, SQLGlot (SQL parsing), Pydantic |
| Databases | MySQL 8.0 (8.0.18 or later is needed for `EXPLAIN ANALYZE`; tested on 8.0.46) |
| Tests | pytest, pytest-cov and httpx (backend); Vitest, jsdom and Testing Library (frontend) |
| Operating system | Windows (built and tested there) |

Sources: `backend/requirements.txt`, `frontend/package.json`, `docs/architecture.md`, `docs/installation.md`.

## 1.5 System architecture

![QueryLens architecture](images/querylens_architecture.svg)

If the picture does not display, here is the same idea in text:

```
Browser (React app, localhost:5173)
   |  HTTP/JSON, /api proxied by Vite
   v
FastAPI backend (127.0.0.1:8000)   routes -> services -> analyzers / optimizers
   |                         |
   | account you type in     | account in backend/.env
   | the Connection page     | (querylens_app)
   v                         v
Target MySQL database        Metadata MySQL database
querylens_demo               querylens_meta
(the data you analyze)       (QueryLens' own history, results, settings)
```

**How the pieces interact (a typical click):**

1. You click a button in the browser, for example **Explain plan**.
2. The React page calls the backend through `/api/...` (the Vite dev server forwards it to port 8000).
3. The backend finds your connection with the **session token** the browser sends, validates the SQL, and sends only the safe statement to the demo database.
4. The backend turns MySQL's answer into a clean result and, for queries that were run or explained, saves a record in the metadata database.
5. The page shows the result.

**Two separate database connections** *(from `docs/architecture.md`)*:

| Connection | Purpose | Credentials |
|---|---|---|
| Target (demo) database | The data being analyzed | Typed in the Database Connection page. Held only in backend memory under an opaque token. Never returned by any API and never written to disk. |
| Metadata database | QueryLens' own tables | `backend/.env` (`META_DB_*`), account `querylens_app`, rights on `querylens_meta` only. |

The metadata account cannot read the demo data, and the demo account (`querylens_dev`) needs only `SELECT` and `INDEX` on `querylens_demo`.

## 1.6 What is read-only, and what is stored

**Read-only (nothing in your data changes):**

- Running a query in the editor, `EXPLAIN`, `EXPLAIN ANALYZE`, equivalence checks, benchmarks and the "same results" check. Every one runs inside `START TRANSACTION READ ONLY`, with a 10-second server-side time limit and a 1,000-row cap on what the page receives (equivalence and same-results checks compare up to 20,000 rows).
- Index analysis reads statistics with read-only `COUNT` queries.
- Approving or rejecting a suggestion only writes a record in QueryLens' own metadata database.

**The one exception: the Index Simulator.** It can run exactly two statement shapes, `CREATE INDEX` and `DROP INDEX`, built on the server from a recommendation you approved, and only after you confirm the exact statement in a dialog. It is the only code in the project that changes a database structure (`backend/app/services/index_ddl.py`).

**Stored in the metadata database (`querylens_meta`)** *(from `docs/architecture.md`, section 7)*:

| Table | What it holds |
|---|---|
| `database_connections` | host, port, user and database name. **No password.** |
| `query_history` | each analyzed query: text, plan facts, estimated cost and rows, the latest measured time and where it came from |
| `optimization_history` | every suggestion, with its status (Proposed, Approved, Rejected, Applied) and equivalence result |
| `performance_metrics` | each benchmark or index simulation result |
| `app_settings` | the slow-query threshold (default 500 ms), benchmark runs (5) and the `EXPLAIN ANALYZE` confirmation limit (200,000 rows) |

> **Question:** "Where do you store passwords?" **Answer:** "Nowhere. The password is sent once to open the connection and is kept only in the running backend's memory. It is not returned to the browser and not written to disk or to any table. A test checks that the password appears in no response and no saved row."

---

# 2. Starting the complete project

All commands below are for **Windows PowerShell in VS Code**. I ran the backend and frontend commands exactly as written and they worked on this PC.

## 2.1 Open the correct folder

1. Start **Visual Studio Code**.
2. Choose **File > Open Folder...**
3. Select `C:\Users\admin\OneDrive\Desktop\sql_query_optimize` and click **Select Folder**.
4. In the Explorer panel you should see: `backend`, `database`, `docs`, `frontend`, `README.md`.

> **Careful:** do not open `backend\.env` or `database\setup_mysql_users.sql` in an editor tab during the demonstration. The first holds the metadata password. The second is where you may have typed real passwords. If either is open, close the tab before sharing your screen.

## 2.2 Make sure MySQL is running

In a PowerShell terminal:

```powershell
Get-Service MySQL80
```

The `Status` column should say `Running` (it did on this PC). If it says `Stopped`, open **Services** (press Windows key, type `services`), find **MySQL80**, and click **Start**. Starting it from a terminal needs an Administrator PowerShell: `Start-Service MySQL80`.

## 2.3 Start the backend (terminal 1)

Open a terminal: **Terminal > New Terminal**. Then:

```powershell
cd C:\Users\admin\OneDrive\Desktop\sql_query_optimize\backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

This is the README's command, written for PowerShell. You do not need to activate the virtual environment, because the command calls the environment's own `python.exe`.

**Successful startup looks like this** (I saw these lines):

```
INFO:     Started server process [...]
INFO:     Waiting for application startup.
INFO:     Application startup complete.
INFO:     Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)
```

Leave this terminal open. It prints a line for every request, which is normal.

Quick check in a browser: `http://127.0.0.1:8000/api/health` should show `{"status":"ok","api":"up","metadata_db":{"ok":true,"mysql_version":"..."}}`. The API reference is at `http://127.0.0.1:8000/docs`.

> **Why `--reload`?** The README uses it so code changes reload automatically. The project notes say it does not always pick up every change on Windows, so after you edit backend code, stop and restart the backend. For a live demonstration you are not editing code, so it is fine.

## 2.4 Start the frontend (terminal 2)

Open a **second** terminal with the **+** button in the terminal panel (do not reuse terminal 1). Then:

```powershell
cd C:\Users\admin\OneDrive\Desktop\sql_query_optimize\frontend
npm run dev
```

**Successful startup looks like this:**

```
  VITE v5.4.x  ready in ... ms

  ➜  Local:   http://localhost:5173/
```

(The arrow may show as odd characters in some terminals. That is only the font.)

## 2.5 Open the application

Open `http://localhost:5173` in your browser. Use exactly this address: the backend only accepts browser requests from `http://localhost:5173` (the `CORS_ORIGINS` setting). The first screen is **System Status**.

**What success looks like:** on System Status, the API badge says `up` and the metadata database badge says `connected · MySQL 8.x`. If you see "Cannot reach the QueryLens API", the backend is not running (go back to 2.3).

## 2.6 Common startup problems

| What you see | Likely cause | Safe fix |
|---|---|---|
| System Status: "Cannot reach the QueryLens API" | Backend not running, or on another port | Start it as in 2.3. Check terminal 1 for an error. |
| System Status: metadata database `unreachable` with an access-denied message | `META_DB_PASSWORD` in `backend\.env` is wrong, or `database\setup_mysql_users.sql` was never run | Fix the password in `backend\.env` (edit it privately, not on screen) and restart the backend. |
| The backend fails to start, or a page says a table or column is missing | The metadata tables are missing or older than the code | From the `backend` folder run `.\.venv\Scripts\python.exe scripts\init_meta.py`. It is safe to run again. |
| "Port 8000 is already in use" or "Port 5173 is already in use" (wording varies) | An old copy is still running | Close the old terminal first (Ctrl+C). To see what uses a port: `Get-NetTCPConnection -LocalPort 8000` (or 5173). Stop only the process you started. |
| `npm` or `node` is not recognized | Node.js missing from PATH | Install or repair Node.js, then reopen VS Code. This project used Node 24.14.0 and npm 11.9.0. |
| The browser page loads but every call fails with a CORS error | You opened a different address, such as `127.0.0.1:5173` | Use `http://localhost:5173`. |
| The page is blank after an update | Old browser tab state | Hard refresh (Ctrl+Shift+R). |

## 2.7 Stopping the servers

In each terminal click inside it and press **Ctrl+C**. Stopping the backend **forgets every database connection** (sessions are in memory only), so next time you reconnect on the Database Connection page. QueryLens' saved history stays in `querylens_meta`.

---

# 3. Demo preparation

## 3.1 Check MySQL and the connection

Already covered in 2.2. To check the **demo database and sample data** without using QueryLens, run the project's own read-only check script. It prompts for the `querylens_dev` password (typed hidden; do not do this on a shared screen):

```powershell
cd C:\Users\admin\OneDrive\Desktop\sql_query_optimize
cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u querylens_dev -p querylens_demo -t < database\verify_demo.sql'
```

(PowerShell does not support the `<` redirection, which is why the `cmd /c` wrapper is used. This command is copied from the header of `database\verify_demo.sql`, and the path to `mysql.exe` exists on this PC.)

**Expected output, according to the script's own comments** (I did not run it, because it needs the password):

| table_name | row_count |
|---|---|
| departments | 20 |
| employees | 200000 |
| students | 20000 |
| customers | 50000 |
| products | 5000 |
| orders | 500000 |

Then a list of indexes: `PRIMARY` on every table, plus `uq_emp_email`, `idx_emp_last_name`, `idx_cust_email`, `idx_prod_category` and `idx_stud_email`, and **nothing** on `employees.department_id` or `orders.customer_id`. That absence is deliberate, so QueryLens has something to recommend.

If the tables are missing, the demo data has not been loaded. Loading it needs the MySQL administrator and takes a while (`docs/installation.md`, step 3). Do this well before the demonstration, not live.

> **Warning:** `database\sample_data.sql` drops and rebuilds the six demo tables. Run it only deliberately, and never against a database you care about. It works inside `querylens_demo` only.

## 3.2 Connect to the correct demo database

On the **Database Connection** page use:

| Field | Value |
|---|---|
| Host | `127.0.0.1` (already filled in) |
| Port | `3306` (already filled in) |
| Username | `querylens_dev` |
| Password | the password you set for `querylens_dev` |
| Database name | `querylens_demo` |

Use `querylens_dev`, **not** `root`. It has only `SELECT` and `INDEX` on `querylens_demo`, which is exactly what QueryLens needs.

## 3.3 Confirm the connection and the sample tables

After **Connect**:

- A green **Connected** badge shows `querylens_dev@127.0.0.1:3306` and the MySQL version.
- **Databases** lists `querylens_demo`.
- **Tables in querylens_demo** lists six tables with estimated rows (these are the storage engine's estimates, not exact counts).
- Click `employees`: columns `employee_id`, `first_name`, `last_name`, `email`, `department_id`, `job_title`, `salary`, `joining_date`, and indexes `PRIMARY`, `uq_emp_email`, `idx_emp_last_name` (no index on `department_id`).

## 3.4 Avoid exposing credentials

- Type the password only into the password field of the Database Connection page. It is masked, and the page clears it after you connect.
- Do not open `backend\.env`, `database\setup_mysql_users.sql`, or a terminal where you typed a password.
- Do not screen-share your browser's saved-password dialog. If the browser offers to save the password, choose **Never** or dismiss it.
- Keep the terminals visible only if they show nothing but server logs. QueryLens' backend does not print passwords.
- The connection details (host, port, user, database) are not secret, but the password is.

## 3.5 Restore any settings changed during the demo

Two things can be left changed by the demonstration:

| Change | How to restore | Where to check |
|---|---|---|
| **Slow-query threshold** (you lower it to show slow queries) | On **Slow Queries**, type `500` in "Threshold (ms)" and click **Save threshold**. 500 ms is the default. | The Dashboard's "Slow queries" card note says "Measured time above 500 ms". |
| **A real index** created by the Index Simulator | On **Index Simulator**, click **Drop index** and confirm. | **Database Connection**, click `employees`: the index list should be back to `PRIMARY`, `uq_emp_email`, `idx_emp_last_name`. |

Never change `QUERY_TIMEOUT_SECONDS` (10 seconds) or the row cap to make a query "work". If a query hits the limit, use a narrower query (Section 5).

## 3.6 Pre-demo checklist

Tick each item the day before and again 10 minutes before:

- [ ] `Get-Service MySQL80` shows Running.
- [ ] Backend started (terminal 1) and shows "Application startup complete".
- [ ] Frontend started (terminal 2) and shows the Local address.
- [ ] `http://localhost:5173` opens; System Status shows API `up` and metadata database `connected`.
- [ ] `verify_demo.sql` showed the expected counts and indexes (done privately, before the audience arrives).
- [ ] Database Connection works with `querylens_dev` and `querylens_demo`; the `employees` table shows **no index** on `department_id`.
- [ ] Slow Queries shows a threshold of 500.
- [ ] `backend\.env` and `setup_mysql_users.sql` are closed in VS Code.
- [ ] Browser zoom is large enough to read (Ctrl + plus), notifications are off, and extra tabs are closed.
- [ ] Section 5 queries are copied into a text file you can paste from (no password in that file).
- [ ] You know whether earlier practice runs left items in Query History and the Dashboard (they will show up in the totals; see Section 8).
- [ ] If you practiced the Index Simulator before, the index was dropped again.

> **Tip for a clean demo:** earlier practice data stays in the metadata database and appears on the Dashboard. That is correct behaviour, not a fault. Decide beforehand whether to explain it ("these include my practice runs") or to demonstrate on top of it.

---

# 4. Full professor demonstration walkthrough

This is the chronological order, matching the sidebar order after the Dashboard. The sidebar order is: **Dashboard, System Status, Database Connection, SQL Query Editor, Query Analysis, Execution Plan, Recommendations, Performance Comparison, Index Simulator, Query History, Slow Queries.** *(Read from `frontend/src/App.jsx`.)*

The walkthrough ends on the Dashboard because it summarizes everything you did. Run the steps in this order so that each later page has something to show.

> **One SQL box shared across pages.** The SQL text is remembered for your browser tab. Whatever you type in the SQL Query Editor appears in Query Analysis, Execution Plan and Recommendations, and each of those pages also has its own text box you can edit. The query names (DQ1, DQ4 and so on) are defined in Section 5.

Time guide: the full walkthrough is about 20 to 25 minutes. The 5 to 8 minute version is in Section 10.

---

## Step 1: System Status

**Where:** sidebar, **System Status** (the first screen when the app opens).

**Do:** nothing to type. Click **Re-check** once.

**Expect:** a table with "API" showing a green `up` badge and "Metadata database" showing a green `connected · MySQL 8.x` badge.

**What QueryLens does:** the page calls `GET /api/health`. The backend answers and runs a tiny query on its own metadata database (`querylens_meta`) to prove it can reach it.

**Why it is useful:** a quick proof that both halves of the system are alive before you start. If something is wrong later, this page tells you which half.

> **Say:** "QueryLens has two databases. This page checks that the web service is up and that its own notebook database, where it keeps history and results, is reachable."

> **Question:** "Why does it need its own database?" **Answer:** "To remember past analyses, your approvals, benchmark results and settings. It uses a separate MySQL account that can touch only that database, so it can never damage the data being analyzed."

> **Fallback:** if it says "Cannot reach the QueryLens API", restart the backend (Section 2.3). If the metadata database shows `unreachable`, see Section 2.6. Do not continue until both are green.

---

## Step 2: Database Connection

**Where:** sidebar, **Database Connection**.

**Type or select:** Host `127.0.0.1`, Port `3306`, Username `querylens_dev`, Password (type it; it is hidden), Database name `querylens_demo`.

**Do:**

1. Click **Test connection** first. It shows MySQL's message without opening a session (the button is disabled until a username is entered).
2. Click **Connect**.
3. Click `querylens_demo` under **Databases**, then click the `employees` table.

**Expect:**

- A green **Connected** bar: `querylens_dev@127.0.0.1:3306`, the MySQL version, and a **Disconnect** button. If the server is older than 8.0.18 you would also see a yellow "EXPLAIN ANALYZE unavailable" badge.
- A **Tables in querylens_demo** table with columns Table, Est. rows, Data, Indexes (six tables).
- A **Structure of querylens_demo.employees** card with **Columns** (Column, Type, Null, Key, Default, Extra) and **Indexes** (Name, Columns, Unique, Type, Cardinality).

**What QueryLens does:** `POST /api/connections/connect` opens a connection to MySQL with the credentials you typed, keeps it in backend memory, and returns only an opaque **session token** (never the password). The browser stores that token in this tab. The table list and structure come from MySQL's `information_schema`.

**Why it is useful:** it proves QueryLens works against a real database and shows the schema you will analyze. It also lets you point out that `department_id` has no index, which sets up the later steps.

> **Say:** "I connect with a restricted account that can only read the demo database and create or drop indexes. The password is used once; the browser only gets a token, and the password is not kept anywhere."

> **Question:** "What if I refresh the page?" **Answer:** "A live session is restored from the token. If the backend was restarted, the token is no longer valid, and I reconnect. Restarting the backend forgets all connections by design."

> **Question:** "Why not root?" **Answer:** "Least privilege. `querylens_dev` can only `SELECT` and create or drop indexes on the demo database, so even a bug could not drop a table."

> **Fallback:** "Access denied" means a wrong username, password or host. Use **Test connection** to see MySQL's exact message. Never try to fix it by giving the account more rights during the demonstration; `database\restore_dev_privileges.sql` (run as root, beforehand) puts `querylens_dev` back to `SELECT, INDEX`.

---

## Step 3: SQL Query Editor

**Where:** sidebar, **SQL Query Editor**.

**Type or select:**

1. Check that the **Database** dropdown shows `querylens_demo`.
2. Type or paste **DQ1** (Section 5): `SELECT department_id, name, location FROM departments ORDER BY department_id;`

**Do:**

1. Click **Execute** (or press Ctrl+Enter).
2. Then click **Analyze**.
3. Replace the text with **DQ2** (the unique email lookup) and **Execute** again.
4. Optional: open the **Examples** dropdown and show that example queries are built in.

**Expect:**

- After Execute: a **Result** card showing **rows returned**, **wall-clock time** (ms) and **database**, with the rows in a table, and a note that the time includes network transfer and fetching rows and is not the optimizer's estimated cost. The line next to the buttons says "Safety limits: read-only SELECT · 10s timeout · max 1,000 rows".
- After Analyze: a **Query structure** card (statement type, tables, filters, joins, grouping, ordering, subqueries).
- If a result has more than 1,000 rows, a yellow notice says only the first 1,000 are shown.

**What QueryLens does:** **Analyze** parses the text with SQLGlot **without contacting MySQL** (it works even when you are not connected). **Execute** first re-validates the query, then runs it on a connection prepared with `USE <database>`, a server-side `max_execution_time` of 10 seconds, a row cap of 1,000 and `START TRANSACTION READ ONLY`. A read-only transaction cannot write or run DDL. Each successful run is saved in Query History with its time.

**Show the safety check (zero risk):** type `SELECT SLEEP(5);` and click **Analyze**. A red box says **"This statement cannot be executed"** and lists the reason. The same box appears for anything that is not a single `SELECT`: more than one statement, `INSERT`, `UPDATE`, `DELETE`, DDL, `SELECT ... INTO`, locking clauses such as `FOR UPDATE`, executable `/*! ... */` comments, and functions such as `SLEEP`, `BENCHMARK` and `LOAD_FILE`. Use **Analyze**, not **Execute**, for refused examples: Analyze only parses and never contacts the database. Do not type destructive statements to show off; `SLEEP` and a two-statement text such as `SELECT 1; SELECT 2;` are enough.

**Why it is useful:** shows the entry point and, more importantly, that the tool cannot be used to change data. The professor sees safety designed in, not promised.

> **Say:** "Before MySQL ever sees my query, QueryLens parses it and refuses anything that is not a single read-only SELECT. Even an allowed query runs in a read-only transaction with a 10-second limit and a 1,000-row cap."

> **Question:** "Is the check just looking for the word DELETE?" **Answer:** "No. It parses the query into a syntax tree with SQLGlot and checks the tree, so tricks like comments or extra statements do not get past it. There are tests for injection-style inputs."

> **Question:** "Why is the time shown here different from the time in Query Analysis?" **Answer:** "This is wall-clock time of one run including sending the rows to the page. EXPLAIN ANALYZE time is MySQL's own measurement for one run without sending rows. They are different measurements."

> **Fallback:** "Connect to a database first" means the session was lost; go to Database Connection. A syntax error shows line and column; fix the text. If a query hits the 10-second limit you will see "ran longer than the 10s limit": use a narrower query (Section 5). Do not raise the limit.

---

## Step 4: Query Analysis

**Where:** sidebar, **Query Analysis**.

**Type or select:** In the text box, paste **DQ4** (`SELECT employee_id, first_name, salary FROM employees WHERE department_id = 10;`). Check **Database** is `querylens_demo`.

**Do:**

1. Click **Explain plan**.
2. Scroll through the result.
3. Click **Run EXPLAIN ANALYZE**. If a dialog "Run this query to measure it?" appears (MySQL estimates more than 200,000 rows), click **Run EXPLAIN ANALYZE** to continue.
4. For contrast, paste **DQ2** (email lookup) and click **Explain plan** again.

**Expect after Explain plan:**

- A **Result** card with a yellow badge **Estimate only: the query was not run**.
- Four numbers: **Estimated cost** (in "units", not seconds), **Estimated rows examined**, and **Actual time** and **Actual rows read** shown as "—" with the note "Not measured. Run EXPLAIN ANALYZE."
- Badges such as **No index used** and **Full table scan: employees**.
- **Explanation in plain English**, a numbered list.
- **Possible problems and good signs**, each with a severity (High, Medium, Low, Good).
- **Table access (join order)** with the access type `ALL` highlighted for `employees`, and a legend: `ALL` full table scan, `index` full index scan, `range` index range, `ref` index lookup, `eq_ref` one row per lookup, `const` single row.
- **Plan tree**, with a **Raw MySQL output** section you can open.

**Expect after EXPLAIN ANALYZE:** the badge becomes green **Measured: the query was run**, and **Actual time** and **Actual rows read** now have values.

**For DQ2:** the table access type should be `const` (a single-row lookup through the unique index) and the findings should be mostly "good signs" *(expected from `docs/sample-queries.md`; confirm on screen)*.

**What QueryLens does:** **Explain plan** runs `EXPLAIN` (the query itself is **not** executed). **Run EXPLAIN ANALYZE** runs the query once (read-only, time-limited) and adds the measured numbers. A plain `EXPLAIN` always runs first; if its estimate exceeds 200,000 rows, QueryLens asks for your confirmation before the real run. The backend then normalizes MySQL's output into a tree, plain-English steps and findings, and saves the query in Query History.

**Why it is useful:** this is the heart of understanding performance. The plan shows whether MySQL reads every row or uses an index.

> **Say:** "Explain plan only asks MySQL what it intends to do, so it costs nothing. EXPLAIN ANALYZE actually runs the query once and measures it. The page labels which one I am looking at, so I never confuse an estimate with a measurement."

> **Question:** "What is estimated cost?" **Answer:** "MySQL's own relative score for a plan, in made-up units. It is never seconds, and you cannot compare it with a time."

> **Question:** "Why would estimated rows differ from actual rows?" **Answer:** "The optimizer guesses from table statistics. If the data is uneven or the statistics are old, the guess can be far off. That is why QueryLens shows both and labels each."

> **Fallback:** if EXPLAIN ANALYZE is slow or stops at 10 seconds, do not repeat it. Use only **Explain plan**, which never runs the query, and say that a measured run needs a narrower query. If your MySQL is older than 8.0.18, `EXPLAIN ANALYZE` is disabled and only **Explain plan** works.

---

## Step 5: Execution Plan (diagram)

**Where:** sidebar, **Execution Plan** (the page title is "Execution Plan Visualization").

**Type or select:** the same query (DQ4) should already be in the box.

**Do:**

1. Click **Show plan**.
2. Click one of the plan boxes (nodes). A panel next to the diagram shows its details.
3. Optionally click **Show plan with EXPLAIN ANALYZE** (same confirmation rules as Step 4).

**Expect:** a **Plan diagram** card with the same estimate/measured badge as before, boxes connected as a tree (for a single-table query it is a small tree: the table scan and a filter), an inspector panel, and a legend. The footer line shows the number of operations and "estimated cost ... (optimizer units, not time)". After EXPLAIN ANALYZE it also shows the measured time.

**What QueryLens does:** it uses the same plan as Query Analysis, drawn with the React Flow library. Every box and number comes from MySQL's real output; nothing is drawn until MySQL returns a plan. If you edit the SQL afterwards, a yellow warning says "The diagram is for an earlier query."

**Why it is useful:** a picture of the plan is far easier to explain than a text table, and it shows join order and operations at a glance.

> **Say:** "Same plan, drawn as a diagram. Each box is a step MySQL performs. This one scans the whole employees table and filters it, which is the cost I want to reduce."

> **Question:** "Is the diagram made up?" **Answer:** "No. Each node is parsed from MySQL's real EXPLAIN output. If MySQL returns no tree, the page says so instead of drawing anything."

> **Fallback:** if the diagram is empty, the message "MySQL returned no operator tree" explains it. Go back to Query Analysis, which shows the same plan as a table and list.

---

## Step 6: Recommendations (rewrites, advice, indexes, equivalence, approval)

**Where:** sidebar, **Recommendations** (page title "Optimization Recommendations").

This step has two parts. **Part A** (index) feeds the Index Simulator in Step 8. **Part B** (rewrite) feeds Performance Comparison in Step 7.

### Part A: an index recommendation

**Type or select:** paste **DQ4** (`SELECT employee_id, first_name, salary FROM employees WHERE department_id = 10;`).

**Do:** click **Analyze query**. Scroll to **Index recommendations**.

**Expect:**

- Under **SQL rewrites and advice**: probably "No rewrite or warning applies" for DQ4, which the page describes as a valid result. (Plan-based advice may appear, such as a scan that needs an index.)
- Under **Index recommendations**: a card titled "Index on `employees` (department_id)" with badges for expected benefit (high, medium or low), single-column, and **Awaiting your decision**. The card has: **Why this index**; **Potential benefit (estimate)** with "rows examined now" and "rows with the index"; **Evidence from your data** (table rows, distinct values, rows your filter matches and their percentage); **Drawbacks** (extra write cost and disk space); the **SQL** (`CREATE INDEX ...`); and buttons **Copy CREATE INDEX**, **Copy DROP INDEX (undo)**, **Approve**, **Reject**.
- A card **Considered but not recommended** may list candidates QueryLens rejected, with reasons (for example, a table under 1,000 rows or a condition that matches more than about 20% of the table).

Click **Approve**. A dialog titled "Approve this index recommendation?" shows the exact statement and says: **"This only records your decision in QueryLens. Your database is not modified and nothing is run."** Click **Approve**. The badge changes to **Approved**.

**What QueryLens does:** it parses the query, finds the columns used in filters, joins, `GROUP BY` and `ORDER BY`, runs read-only `COUNT` queries to measure how selective each column is, reads the existing indexes, and applies its index rules (`INDEX_FILTER`, `INDEX_JOIN`, `INDEX_GROUP`, `INDEX_ORDER`, `INDEX_COMPOSITE`). The recommendation and your decision are stored in `optimization_history`.

**Why it is useful:** it explains **why** an index would help and **what it costs**, instead of just saying "add an index". The drawbacks show that indexes are a trade-off.

> **Say:** "QueryLens does not just say 'add an index'. It shows the evidence from my data, the expected benefit labelled as an estimate, and the drawbacks. Approving only records my decision; nothing is created yet."

> **Question:** "How does it decide which columns?" **Answer:** "By fixed rules over the parsed query: columns in WHERE, JOIN, GROUP BY and ORDER BY. It measures selectivity with read-only COUNT queries and skips an index when the table is tiny, an equal index already exists, or the condition matches most of the table."

> **Question:** "Is the benefit guaranteed?" **Answer:** "No. It is an estimate from the optimizer. The real proof comes from the Index Simulator's measurement."

> **Fallback:** "No index is recommended for this query" is a valid result, and the page lists why each candidate was skipped. If you must have a recommendation, use DQ15 (Section 5), which is documented to give a composite-index recommendation.

### Part B: a rewrite, equivalence check and approval

**Type or select:** replace the text with **DQ6b**:

```sql
SELECT employee_id, joining_date FROM employees WHERE YEAR(joining_date) = 2022 AND department_id = 10;
```

**Do:**

1. Click **Analyze query**.
2. In **SQL rewrites and advice**, find the card for the YEAR rewrite and read it.
3. Click **Check equivalence**. In the dialog "Run both queries to compare their results?" click **Run the check**.
4. When the badge says **Same results on current data**, click **Approve** and confirm.

**Expect:**

- A rewrite card titled **"Compare the date column to a range instead of using YEAR()"** (the rule `REWRITE_YEAR`). Offline, the project's own rule produced this suggested SQL:
  ```sql
  SELECT employee_id, joining_date FROM employees WHERE joining_date >= '2022-01-01' AND joining_date < '2023-01-01' AND department_id = 10
  ```
- Sections: **What changes** (before and after), **Original query** and **Suggested query** side by side, **This is only equivalent because** (the assumptions), **Checked before showing** (valid SQL syntax, single read-only SELECT, accepted by MySQL via EXPLAIN and not run), **Optimizer estimates (not measurements)** with a label such as "Lower estimate" or "Similar estimate", and **Does it return the same result?**
- Before the check, the page says "Equivalence not checked yet" and "QueryLens does not claim this rewrite is correct until you check it."
- After the check: a green **Same results on current data** badge with a sentence such as "Identical results on the data as of ... : N rows, same columns", ending with "This shows equivalence on the current data only; it is not a proof." (The row count in that sentence is whatever your data gives.)
- After approving: the badge shows **Approved**.

**What QueryLens does:** the rule engine edits the syntax tree and then asks MySQL to `EXPLAIN` the new query; a rewrite is shown **only if MySQL accepts it**. Rejected rewrites are listed under "Rewrites that were generated but not shown". **Check equivalence** runs **both** the original and the rewrite (read-only, time-limited, up to 20,000 rows each) and compares columns and rows as a set. If the query has an `ORDER BY`, the row order is compared and reported too. If either query hits the time limit or has more than 20,000 rows, the result is **Check inconclusive** and nothing is approved or marked verified.

**Why it is useful:** a faster query that returns different rows is not an optimization. QueryLens makes you prove equivalence before it lets you benchmark.

> **Say:** "A rewrite is only useful if it returns exactly the same rows. QueryLens won't let me benchmark a rewrite until it has run both and compared the results. And it says 'on today's data', because it is a check, not a proof."

> **Question:** "Why does YEAR(joining_date) = 2022 slow the query?" **Answer:** "MySQL must compute YEAR() for every row, so it cannot use an index on joining_date. A date range on the bare column is equivalent and index-friendly."

> **Question:** "Can you prove the rewrite is always correct?" **Answer:** "No. The rule records its assumptions, such as the column being a DATE, and the equivalence check compares results on the current data only. The page says so."

> **Fallback:** if the check says **Check inconclusive**, read the sentence: the query may have hit the time limit or returned more than 20,000 rows. QueryLens will not raise the limit. Use a narrower query, such as the DQ6b above, which filters further by department. If **Different results** appears, the rewrite is not equivalent: show that as the safety net working, and do not benchmark it. If no rewrite appears at all, "No rewrite or warning applies" is a valid result; try DQ6c or DQ7 (Section 5).

---

## Step 7: Performance Comparison

**Where:** sidebar, **Performance Comparison**.

**Needs:** a rewrite that is both **approved** and **equivalence-verified** (Step 6 Part B). Otherwise the page shows "No rewrites to benchmark yet" or a yellow reason such as "Check its equivalence first".

**Do:**

1. In **Choose a rewrite**, open the dropdown and select your rewrite from the group **Ready to benchmark** (entries look like `#id · title · database`).
2. Leave **Measured runs per query** at 5 (allowed range 3 to 20).
3. Click **Run benchmark**. A dialog "Run both queries several times?" says how many times each query will run (runs + 1: one warm-up and the measured runs) plus one `EXPLAIN ANALYZE` of each. Click **Run benchmark**.
4. Wait. A yellow note says it "can take up to a minute".

**Expect:**

- A **Result** card with a verdict badge: **Faster**, **Slower**, **No clear difference** or **Not enough data**; a large headline figure; and four numbers: original average, optimized average, change in average time ("negative = slower") and change in median.
- An explanation sentence and **What to keep in mind** (caveats).
- A **Graphs** card (average times, every individual run, and rows involved) and a table **Numbers behind the graphs**.
- **Earlier benchmarks of this rewrite** with a **Show** button for each.

> **Important: do not promise a result.** With no index on `joining_date`, the rewritten query still has to scan the table, so the honest outcome can be **No clear difference**, a small improvement, or even **Slower**. Whatever the verdict is, you read it as shown. If the professor asks "is it faster?", the answer is the badge on screen, not what you hoped. (The project's own first real rewrite benchmark was **Slower**, and it is kept visible as Slower in history; `docs/architecture.md`.)

**What QueryLens does:** per query one **warm-up** run that is discarded, then the measured runs **alternate** between the original and the rewrite so caching affects both equally. The whole benchmark stops after 60 seconds, and the result then says how many runs it used. Times are wall-clock milliseconds including fetching every row. A timed-out run is saved as a lower bound and left out of averages. The verdict compares the means with their standard error: a change counts only if it is more than **2.5 standard errors** and at least **5%** of the original average; smaller or noisy changes are **No clear difference**; too few usable runs is **Not enough data**. The result is saved in `performance_metrics`.

**Why it is useful:** it turns "I think this is faster" into a measurement with an honest verdict.

> **Say:** "I do not trust a single run. QueryLens warms the cache once, then alternates the two queries several times and compares the averages against the run-to-run noise. If the difference is not clearly bigger than the noise, it says 'No clear difference' rather than calling it an improvement."

> **Question:** "Why alternate the runs?" **Answer:** "So caching and other load affect both queries equally. If I ran all of one then all of the other, the second could look faster just because the data was already in memory."

> **Question:** "Why 2.5 standard errors and 5%?" **Answer:** "It is the project's rule to avoid calling noise an improvement: the change must be statistically clear and also big enough to matter. These are design choices written in the code and documentation, not universal constants."

> **Question:** "What if the rewrite is slower?" **Answer:** "Then QueryLens shows Slower, everywhere, and keeps it in the history. It never hides a bad result."

> **Fallback:** if the page says it is not ready, follow its link back to Recommendations and finish the check and approval. If the run is cut at 60 seconds, the result says it used fewer runs; that is acceptable, explain it. If the verdict is **Slower** or **No clear difference**, say so plainly, then move on to the Index Simulator, which is the next lever.

---

## Step 8: Index Simulator

**Where:** sidebar, **Index Simulator** (page title "Index Impact Simulator").

> **This page changes your database when you ask it to.** A yellow banner at the top says so. It creates a real index in `querylens_demo` and you must drop it afterwards (this step ends with that).

**Needs:** an **approved index recommendation** (Step 6 Part A), and a live connection with the `INDEX` privilege (`querylens_dev` has it).

**Do:**

1. Under **Choose an index**, select your index from **Approved, not created yet**. The page shows "Query it should speed up".
2. Read the **What would happen (read from your database now)** card: the engine, estimated rows, the row limit (5,000,000) and "index does not exist yet". Read the **Statement QueryLens would run** (it ends with `ALGORITHM=INPLACE, LOCK=NONE`), the existing indexes and the drop statement.
3. Leave **Measured runs per phase** at 5.
4. Click **Create index and measure**. Read the dialog "Create a real index in your database?" (it shows the exact statement) and click **Create index and measure** to confirm.
5. Wait. A yellow note says it measures, creates the index, then measures again, and "can take a few minutes on a large table".
6. Read the result (below).
7. Click **Drop index** and confirm in the dialog "Drop this index?".

**Expect:**

- A green notice: `The index "..." now exists in querylens_demo. It stays there until you drop it.`
- The **Result** card with a verdict (same four outcomes as Step 7), where "original" means **before the index** and "optimized" means **after the index**.
- **Did the results stay the same?** with a badge, and **Execution plan before and after**, which says in words whether the full scan was really replaced and whether MySQL used the new index.
- Graphs, numbers, and **Earlier simulations of this index**.
- After dropping: the recommendation goes back to **Approved**, the index is gone, and the measurement stays in the history.

**What QueryLens does:** it checks every gate first (the recommendation is approved, the table and columns exist, no equal index exists, the table is InnoDB and at most 5,000,000 estimated rows, and the query runs and is measurable). Then it measures the query several times as a baseline (if that fails, **no index is created**), builds the index with `CREATE INDEX ... ALGORITHM=INPLACE LOCK=NONE` on its own short-lived connection, measures the same query again, compares the plan before and after, and checks that the results are the same (up to 20,000 rows). `ALGORITHM=INPLACE LOCK=NONE` means MySQL refuses instead of blocking other users' writes if it cannot build the index online. The browser never sends SQL: the statement is rebuilt on the server from the stored recommendation. QueryLens never drops an index by itself.

**Why it is useful:** it replaces "an index probably helps" with a measurement on your own data, with the plan before and after as evidence.

> **Say:** "This is the only place QueryLens changes the database, and only after I approved the index and confirmed the exact statement. It measures the query before and after, checks the results are unchanged, and I can drop the index again."

> **Question:** "Isn't it dangerous to create an index on a live table?" **Answer:** "The index is built online with ALGORITHM=INPLACE and LOCK=NONE. If MySQL cannot do that without blocking writes, it refuses and nothing changes. The tool is meant for a development database, and the account has only the INDEX privilege."

> **Question:** "What does the simulator not measure?" **Answer:** "The cost of keeping the index up to date on inserts, updates and deletes, and the disk space it uses. A faster read can still be a bad trade, and the page says so. Also, before and after cannot be interleaved, so this is weaker evidence than the rewrite benchmark."

> **Question:** "What if something fails halfway?" **Answer:** "If it fails after the index exists, the index stays, the answer says whether it exists, and nothing is dropped automatically. I can drop it from this page."

> **Fallback:** a red message with a reason is a safety gate working: "permission denied" means the account lacks the INDEX privilege; "a name already in use" or an existing index with the same leading columns means the index already exists (the earlier practice run was not dropped); "table over the row limit" does not apply to the 200,000-row demo table. If the **Same results** badge says results were not compared or differ, no speed claim is made; read the sentence. If the result says the plan did not use the new index, say that plainly. **Always end with Drop index**; if the button reads **Reset status**, the index is already gone and only QueryLens' record is reset.

---

## Step 9: Query History

**Where:** sidebar, **Query History**.

**Do:**

1. Look at the table, newest first.
2. Type part of a query in **Search** (for example `employees`) and click **Search**.
3. Try the **Timing** filter ("Has a measured time") or **Min time (ms)** and **Max time (ms)**. Click **Clear filters**.
4. Click a query. A **Saved query #N** card opens.

**Expect:**

- A table with columns **Query**, **Database**, **Type** (Simple, Join, Subquery, Aggregate or Set operation), **Execution time** (with the source in brackets: run in editor, EXPLAIN ANALYZE, benchmark average, or "stopped at the time limit"), **Index usage** (Full table scan, Uses an index, No index needed, Not known), **Recommendations**, **Last analyzed**. Sortable columns have ▲/▼; the page size is 15.
- In the **Saved query** card: **Measured time**, **Rows returned (measured)**, **Estimated rows examined** and **Estimated cost** (the last two greyed as estimates), buttons **Open in SQL Editor / Query Analysis / Execution Plan / Recommendations**, the **Structure found in the query**, and **Recommendations and benchmarks** with the verdict badge and **Open this benchmark** or **Open this simulation** buttons.

**What QueryLens does:** it reads the saved rows from `query_history`, `optimization_history` and `performance_metrics` in the metadata database. It needs **no connection** to the demo database. Queries are saved automatically when you run one in the SQL Query Editor, explain one in Query Analysis, or analyze one in Recommendations. Reopening a query only puts its text into that page; nothing runs until you press a button there.

**Why it is useful:** you can show a trail of everything measured, including results that were not flattering.

> **Say:** "Everything I did is saved with where each time came from, because a run in the editor, an EXPLAIN ANALYZE and a benchmark average are different measurements and must not be mixed up."

> **Question:** "Why do some queries say 'not measured'?" **Answer:** "They were only explained or analyzed, never run, so no time exists. QueryLens will not invent one, and a query with no time is never treated as fast."

> **Fallback:** an empty history says "No saved queries yet" with links; run a query in the SQL Query Editor first. If a filter hides everything, **Clear filters**. A time filter shows only queries that have a measured time.

---

## Step 10: Slow Queries (threshold, causes, analyze again, re-measure)

**Where:** sidebar, **Slow Queries**.

**Do:**

1. Look at the **Slow-query threshold** card. Note the number in **Threshold (ms)**. Default: 500. **Write it down, so you can restore it.**
2. To make slow queries appear on a fast machine, type a threshold lower than the slowest times you saw in Query History (for example `100`, or whatever sits just under your slowest measured time). Click **Save threshold**.
3. In the list, click one query. A **Slow query #N** card opens.
4. Read **Possible causes**.
5. Click **Analyze again** (needs a connection). Read **Fresh analysis of this query**.
6. Click **Re-measure**. In the dialog "Run this query once to measure it?" click **Run and measure**.
7. **Restore the threshold:** type `500`, click **Save threshold**.

**Expect:**

- A green message after saving: "Slow-query threshold saved: N ms. The Dashboard uses the same threshold."
- The list shows "N slow queries (over X ms)" with columns **Query**, **Database**, **Execution time** (with the source), **Over threshold** (for example `2.5×`, or `at least 2.5×` for a query that was stopped at the time limit), **Possible causes** (chips), **Recommendations** (a count), **Measured**. If nothing exceeds the threshold the page says "No slow queries" and tells you that lowering the threshold shows more.
- **Possible causes** are things like a full table scan, a function on a filtered column, a correlated subquery, or a sort without a limit. Each has evidence and a hint. The page reminds you that these are possibilities from the saved plan and text, not a diagnosis.
- **Analyze again** shows the current plan summary, index recommendations and rewrite suggestions, and says "Nothing was applied". It does **not** run the query.
- **Re-measure** runs the query once and shows a message: "Measured X ms (run in editor). It is still above the ... threshold" or "It is no longer above ... so it leaves the slow list."

**What QueryLens does:** a query is **slow** when its **latest measured time is strictly above the threshold** (1 ms to 1 hour). The threshold is saved in QueryLens' own `app_settings` and nothing in your database changes. A query **stopped by the 10-second limit** only has a lower bound, so it is shown as "at least N ms". A query that was **only explained** has no time and is **never listed**. The causes are computed from the saved plan and the query text (`backend/app/optimizers/slow_causes.py`). The Dashboard uses the same rule and setting.

**Why it is useful:** it points you to what to fix first and why, using evidence rather than guesses.

> **Say:** "A query is slow if its measured time is above a threshold I choose. If MySQL had to stop it at 10 seconds, I only know it took at least that long, so QueryLens says 'at least'. The causes are possibilities drawn from the saved plan, not a diagnosis."

> **Question:** "Is this the MySQL slow query log?" **Answer:** "No. It only sees what QueryLens itself ran or measured. It is not a server-wide log. The page says so."

> **Question:** "Why can the same query have different times?" **Answer:** "Times come from different measurements and are affected by caching and load. The source is shown next to each time. Re-measure makes a new run."

> **Fallback:** if the list is empty: run some queries first (Step 3 and 4), or lower the threshold. Analyze again and Re-measure are disabled when not connected; reconnect. If a query keeps stopping at the limit, narrow it. **Always restore the threshold to 500 afterwards.**

---

## Step 11: Dashboard (the finale)

**Where:** sidebar, **Dashboard** (first item). Full details are in Section 8.

**Do:** open it, optionally choose **querylens_demo** in the **Database** dropdown, and walk the page from the top: five cards, **Benchmark results**, **Graphs**, **Recent query analyses**, **How these numbers are calculated**.

**Why it is useful:** it ties the whole demonstration together, and every number can be traced to a page you just used.

> **Say:** "This dashboard is computed from the saved history. Nothing is typed in. Let me show how each number matches what we just did."

---

# 5. Query examples

All queries use only the real `querylens_demo` schema from `database/sample_data.sql`. Each is **a single read-only `SELECT`**, so QueryLens accepts it and runs it read-only with the 10-second limit. I did not run them against your database. "Expected" describes the intention, based on the project's `docs/sample-queries.md` and `database/demonstration_queries.sql` and the rule check I ran. It is **not** a measured result: believe the plan QueryLens shows you, and never quote a time that is not on screen.

## 5.1 The demo schema in one glance

| Table | Columns | Rows (expected) | Indexes at start |
|---|---|---:|---|
| `departments` | department_id, name, location | 20 | primary key |
| `employees` | employee_id, first_name, last_name, email, department_id, job_title, salary, joining_date | 200,000 | primary key, unique `email`, `last_name` |
| `students` | student_id, name, email, department_id, enrollment_year, gpa, city | 20,000 | primary key, `email` |
| `customers` | customer_id, name, email, city, country, created_at | 50,000 | primary key, `email` |
| `products` | product_id, name, category, price, stock | 5,000 | primary key, `category` |
| `orders` | order_id, customer_id, product_id, quantity, order_date, status, total_amount | 500,000 | primary key only |

The data is generated with a fixed seed, so every installation gets the same rows. Orders are dated 2022 to 2024, and employees joined between 2015 and 2024. There is deliberately **no index** on `employees.department_id`, `students.department_id`, `orders.customer_id`, `orders.product_id`, `salary`, `joining_date`, `order_date`, `status`, `gpa` or `customers.city`.

## 5.2 The demonstration queries

Use them in this order: simple first, then richer ones. "Safe" below always means "a single read-only SELECT that QueryLens runs read-only"; it does not guarantee a fast query.

### DQ1: List the departments (simplest)

```sql
SELECT department_id, name, location FROM departments ORDER BY department_id;
```

- **Returns:** every department with its name and city (20 rows expected).
- **Why:** the smallest possible first run; proves the connection and the Result card.
- **Use on:** SQL Query Editor (Step 3).
- **Expect:** a small table and a few milliseconds. The plan is a scan of a tiny table.
- **Safe:** yes, read-only, tiny.

### DQ2: Look up one employee by email (the "good" baseline)

```sql
SELECT employee_id, first_name, last_name, email FROM employees WHERE email = 'emp1500@querylens.test';
```

- **Returns:** the one employee with that email.
- **Why:** the email column has a unique index, so this shows what a good plan looks like.
- **Use on:** SQL Query Editor (Step 3), Query Analysis (Step 4, contrast).
- **Expect:** one row; access type `const` and mostly "good signs" *(from docs/sample-queries.md; confirm on screen)*. No rewrite should be needed.
- **Safe:** yes, one row.

### DQ3: Employees with a given last name (a normal index)

```sql
SELECT employee_id, first_name, salary FROM employees WHERE last_name = 'Sharma';
```

- **Returns:** the employees whose last name is Sharma.
- **Why:** shows an index lookup on a non-unique index (`idx_emp_last_name`).
- **Use on:** Query Analysis.
- **Expect:** access type `ref` on `idx_emp_last_name` *(from docs/sample-queries.md)*. Many employees share the name, so the editor will probably show the "first 1,000 rows" notice.
- **Safe:** yes. It may return a large result, but the page receives at most 1,000 rows.

### DQ4: Employees in one department (filter on an unindexed column) — the index demo query

```sql
SELECT employee_id, first_name, salary FROM employees WHERE department_id = 10;
```

- **Returns:** the employees of department 10.
- **Why:** `department_id` has no index, so MySQL must read every employee row. This is the classic missing-index example and the query for Recommendations Part A and the Index Simulator.
- **Use on:** Query Analysis (Step 4), Execution Plan (Step 5), Recommendations (Step 6A), Index Simulator (Step 8).
- **Expect:** a full table scan and "No index used" in the plan, and an index recommendation on `employees(department_id)` *(from docs/sample-queries.md; confirm on screen)*. In the editor the result is large, so the notice about 1,000 rows may appear.
- **Safe:** yes.

> The project's own list uses `SELECT * FROM employees WHERE department_id = 10;` (its query 1). Both work. The column-list version is used here to avoid fetching every column, and it does not trigger the `SELECT *` rewrite, which keeps the index demonstration clean. If you want to show the `SELECT *` rewrite, use DQ5.

### DQ5: `SELECT *` over a large table (the "select star" rewrite)

```sql
SELECT * FROM orders WHERE status = 'PENDING';
```

- **Returns:** every column of the orders whose status is PENDING.
- **Why:** shows the `SELECT *` rewrite and that a very common value (`status` has only a few values) does not deserve an index.
- **Use on:** Recommendations.
- **Expect:** the `REWRITE_SELECT_STAR` suggestion, a full scan, and probably no index recommendation, because the condition matches a large share of the table *(the rule fires: verified offline; the index decision is from docs/sample-queries.md)*.
- **Safe and slower:** read-only, but it scans 500,000 rows and returns a large result, which the page caps at 1,000 rows. If it is slow, skip it; use DQ4 instead.

### DQ6: A function in the WHERE clause (the YEAR rewrite)

Full version (from the project's examples):

```sql
SELECT employee_id, joining_date FROM employees WHERE YEAR(joining_date) = 2022;
```

- **Returns:** the employees who joined in 2022.
- **Why:** `YEAR(joining_date)` blocks index use, so QueryLens suggests a date range (`REWRITE_YEAR`).
- **Warning:** this matches roughly one tenth of the employees (dates spread over about ten years), which is of the order of the 20,000-row equivalence-check cap. The **equivalence check may be Inconclusive** for this version. Use DQ6b for the live demo.

**DQ6b (recommended for the live demo):**

```sql
SELECT employee_id, joining_date FROM employees WHERE YEAR(joining_date) = 2022 AND department_id = 10;
```

- **Returns:** the department-10 employees who joined in 2022 (of the order of a thousand rows, derived from how the demo data is generated, not measured).
- **Use on:** Recommendations (Step 6B), then Performance Comparison (Step 7).
- **Expect:** the rewrite card "Compare the date column to a range instead of using YEAR()". Verified offline with the project's code, the suggested SQL is:
  ```sql
  SELECT employee_id, joining_date FROM employees WHERE joining_date >= '2022-01-01' AND joining_date < '2023-01-01' AND department_id = 10
  ```
- **Safe:** yes. The result is small enough for the equivalence check.

**DQ6c (an alternative narrow rewrite):**

```sql
SELECT employee_id, joining_date FROM employees WHERE YEAR(joining_date) = 2023 AND last_name = 'Sharma' AND department_id = 10;
```

- Same rule fires (verified offline). It uses the `last_name` index, so MySQL's plan differs; useful for a second comparison.

### DQ7: The same intent written as a range (what the rewrite produces)

```sql
SELECT employee_id, joining_date FROM employees WHERE joining_date >= '2022-01-01' AND joining_date < '2023-01-01';
```

- **Why:** shows what the rewrite from DQ6 looks like when written by hand. It stays a scan until `joining_date` is indexed, so it demonstrates why a rewrite and an index are separate levers.
- **Use on:** Query Analysis.
- **Expect:** no `YEAR()` problem; no rewrite offered (verified offline).
- **Safe:** yes, but it returns a large result (capped at 1,000 rows in the page).

### DQ8: A join with a primary-key lookup

```sql
SELECT o.order_id, p.name, p.category
FROM orders o JOIN products p ON p.product_id = o.product_id
WHERE o.order_date >= '2024-06-01' AND o.order_date < '2024-07-01';
```

- **Returns:** the orders of June 2024, each with its product name and category.
- **Why:** shows a join where one side is a primary-key lookup (`products.product_id`) and the other side is scanned for a date range.
- **Use on:** Query Analysis, Execution Plan (the diagram with two tables is a good picture).
- **Expect:** a primary-key lookup on `products`, a scan of `orders` for the date range *(from docs/sample-queries.md)*. QueryLens may mention that `order_date` has no index.
- **Safe and moderately heavy:** scans `orders` (500,000 rows). It should be fine under the 10-second limit, but it is not instant.

### DQ9: A join with a missing index on the join column

```sql
SELECT c.name, o.order_id, o.total_amount
FROM customers c JOIN orders o ON o.customer_id = c.customer_id
WHERE c.city = 'Chennai';
```

- **Returns:** the orders of customers who live in Chennai.
- **Why:** `orders.customer_id` has no index, so the join must scan `orders`. This is the join version of the missing-index story.
- **Use on:** Recommendations, Execution Plan.
- **Expect:** a full scan on `orders`, a "join needs an index" warning (`ADVICE_JOIN_NEEDS_INDEX`) and an index recommendation on `orders.customer_id` *(from docs/sample-queries.md; plan-based advice, not checked offline)*.
- **May be slow:** scans a 500,000-row table and returns a large result. If it stops at 10 seconds, that is the safety limit working. **Safer alternative:** run DQ8, or run **Explain plan** only (it never runs the query).

### DQ10: Sorting without a helpful index

```sql
SELECT employee_id, salary FROM employees ORDER BY salary DESC LIMIT 100;
```

- **Returns:** the 100 best-paid employees.
- **Why:** there is no index on `salary`, so MySQL has to sort. It shows the "Filesort" badge.
- **Use on:** Query Analysis.
- **Expect:** a filesort in the plan and possibly an index suggestion on `salary` *(from docs/sample-queries.md)*.
- **Safe:** yes, returns at most 100 rows.

### DQ11: Grouping and aggregation

```sql
SELECT department_id, COUNT(*) AS headcount, AVG(salary) AS avg_salary
FROM employees GROUP BY department_id;
```

- **Returns:** one row per department with its headcount and average salary (20 rows).
- **Why:** shows aggregation and typically a temporary table in the plan.
- **Use on:** SQL Query Editor, Query Analysis.
- **Expect:** a scan of the employees table and probably a temporary table; whether QueryLens recommends an index depends on the plan *(from docs/sample-queries.md)*.
- **Safe:** yes, small result.

### DQ12: A heavier aggregate with a date range (showing several plan problems at once)

```sql
SELECT customer_id, SUM(total_amount) AS spent
FROM orders WHERE order_date >= '2024-01-01'
GROUP BY customer_id ORDER BY spent DESC LIMIT 20;
```

- **Returns:** the 20 customers who spent the most from 2024 onward.
- **Why:** combines a filter, grouping and sorting. The plan usually shows a scan, a temporary table and a filesort.
- **Use on:** Query Analysis, Recommendations.
- **Expect:** a scan on `orders`, a temporary table and a filesort *(from docs/sample-queries.md)*.
- **Possibly slow:** it aggregates a large part of the 500,000-row table. If it stops at the limit, use **Explain plan** only, or add `AND order_date < '2024-02-01'` to narrow it.

### DQ13: A subquery in WHERE

```sql
SELECT name FROM customers
WHERE customer_id IN (SELECT customer_id FROM orders WHERE total_amount > 990);
```

- **Returns:** the names of customers who placed an order above 990.
- **Why:** shows a subquery. MySQL usually turns it into a semi-join, and the plan tells you what it really did.
- **Use on:** Query Analysis, Execution Plan.
- **Expect:** no rewrite rule applies (verified offline); read the plan to see how MySQL handled it.
- **Safe and moderately heavy:** scans `orders`.

### DQ14: A leading-wildcard search (QueryLens says "no index can help")

```sql
SELECT student_id, name FROM students WHERE email LIKE '%college.test';
```

- **Returns:** the students whose email ends with `college.test`.
- **Why:** a normal index cannot help when the pattern starts with `%`. QueryLens gives **advice**, not a rewrite, and does not recommend a useless index.
- **Use on:** Recommendations.
- **Expect:** an advice card titled "LIKE '%college.test' starts with a wildcard" (rule `ADVICE_LEADING_WILDCARD`; verified offline). It mentions a FULLTEXT index, a reversed copy of the column, or a prefix pattern as alternatives.
- **Safe:** yes (20,000 students).

### DQ15: A multi-condition filter with a sort (composite index)

```sql
SELECT student_id, gpa FROM students WHERE department_id = 5 AND enrollment_year = 2021 ORDER BY gpa DESC;
```

- **Returns:** the 2021 students of department 5, best GPA first.
- **Why:** two filters and a sort: the textbook candidate for a **composite index**.
- **Use on:** Recommendations (a second index example).
- **Expect:** a composite index recommendation covering the filters and the sort column *(from docs/sample-queries.md; confirm on screen)*.
- **Safe:** yes.

### DQ16: More rewrites that are quick to show

These return very little, so they are good for a fast live example of other rules. All verified offline.

```sql
-- OR on one column becomes IN (REWRITE_OR_TO_IN)
SELECT employee_id, job_title FROM employees WHERE job_title = 'Manager' OR job_title = 'Lead';
```
```sql
-- HAVING that could be WHERE (REWRITE_HAVING_TO_WHERE), returns one row
SELECT department_id, COUNT(*) AS n FROM employees GROUP BY department_id HAVING department_id = 4;
```
```sql
-- Function on a text column (REWRITE_CASE)
SELECT employee_id FROM employees WHERE LOWER(last_name) = 'sharma';
```

- **Safe:** yes. **Caution:** the first and third return a large number of rows (capped at 1,000 in the page, and over the 20,000-row equivalence cap), so do **not** run **Check equivalence** on them. Use them only to **show the suggestion**. For equivalence, stay with DQ6b.

### DQ17: A correlated subquery (the most impressive rewrite, and risky live)

```sql
SELECT e.employee_id, e.salary
FROM employees e
WHERE e.salary > (SELECT AVG(salary) FROM employees WHERE department_id = e.department_id)
LIMIT 50;
```

- **Returns:** up to 50 employees paid above their department's average.
- **Why:** a subquery that runs once per outer row, the classic slow pattern. QueryLens rewrites it to a join with a pre-computed average per department (`REWRITE_CORRELATED_SUBQUERY`, verified offline).
- **Use on:** Recommendations (to **show** the suggestion and the optimizer estimates).
- **Warning:** the original query may be slow, and the repository contains a diagnostic script for a rewrite whose equivalence check was slow (`backend/scripts/diagnose_rewrite_timing.py`). Do **not** run **Check equivalence** or a benchmark on this live; it can end as "Check inconclusive" at the 10-second limit. **Safer alternative:** show only the suggestion and the estimates, or use DQ6b for the equivalence and benchmark demonstration.

## 5.3 Which query for which feature (cheat sheet)

| Feature | Use |
|---|---|
| First run, connection proof | DQ1 |
| "What a good plan looks like" | DQ2 (then DQ4 for contrast) |
| Explain plan and EXPLAIN ANALYZE | DQ4 (and DQ2) |
| Execution Plan diagram | DQ4, or DQ8 for a two-table diagram |
| Index recommendation, approval | DQ4 |
| Composite index | DQ15 |
| Advice (no index can help) | DQ14 |
| Rewrite suggestion | DQ6b (also DQ5, DQ16) |
| Equivalence check | DQ6b |
| Performance Comparison | DQ6b (an approved, verified rewrite) |
| Index Simulator | DQ4 (an approved index) |
| Slow-query list | any queries you ran; lower the threshold |
| History and Dashboard | everything above |

---

# 6. Explaining the results and terminology

Each explanation below ends with a small example you can say aloud.

## 6.1 SQL execution time and why it varies

Execution time is how long MySQL (or the whole round trip) takes. The same query can give different times on different runs because of:

- **Caching:** MySQL keeps recently used data in memory. The first run reads from disk and is slower; later runs are faster.
- **Other load** on the computer (browser, antivirus, OneDrive sync).
- **Fetching rows:** QueryLens' wall-clock time includes sending every row back to the page.

QueryLens shows where each time came from: **run in editor**, **EXPLAIN ANALYZE**, **benchmark average** or **stopped at the time limit**. They are different measurements.

> *Example:* "Running the same query three times might give 120 ms, 95 ms and 90 ms. The first was slower because the data was not in memory yet."

## 6.2 Query plans and access methods

A **query plan** is MySQL's chosen method for running a query. The most important column is the **access type** of each table:

| Access type | Meaning | Good or bad |
|---|---|---|
| `ALL` | **Full table scan**: read every row | Bad on big tables |
| `index` | Full **index** scan: read the whole index | Better than ALL, still reads everything |
| `range` | A range of an index | Good |
| `ref` | Index lookup returning matching rows | Good |
| `eq_ref` | One row per lookup (joins on a unique key) | Very good |
| `const` | A single row, found through a unique key | Best |

*(The same legend is shown on the Query Analysis page.)*

> *Example:* "`WHERE email = '...'` uses the unique index, so the access type is `const`: one row. `WHERE department_id = 10` has no index, so it is `ALL`: MySQL reads all 200,000 rows to find them."

## 6.3 Indexes and index recommendations

An **index** is like a book's index: a sorted list that lets the database jump to matching rows instead of reading everything. The price: every `INSERT`, `UPDATE` and `DELETE` must also update the index, and the index uses disk space. So an index is a trade-off, and QueryLens lists the drawbacks next to each recommendation. It also declines to recommend an index when it would not help (a tiny table, an equal index already exists, the condition matches most of the table, or the pattern starts with `%`).

> *Example:* "An index on `department_id` lets MySQL jump to department 10's employees. The drawback: each new employee insert must also update that index."

## 6.4 Estimated rows versus actual rows

- **Estimated rows** are MySQL's guess from table statistics. It is a number, not a measurement.
- **Actual rows** are what MySQL really read or returned in a real run (`EXPLAIN ANALYZE` or the editor).

They can differ a lot. QueryLens shows both and labels the estimate as an estimate. Estimated **cost** is a relative score in made-up units, never seconds.

> *Example:* "The optimizer might guess 10,000 rows but actually read 9,950. If the guess is 10,000 and the reality is 200,000, the plan it chose may be poor. That is why the page shows both."

## 6.5 Full table scans

A **full table scan** means MySQL reads every row of a table. It is fine for a tiny table and expensive for a large one. QueryLens shows it as the badge **Full table scan: table** and in the Index usage chart.

## 6.6 Query rewrites and equivalence checking

A **rewrite** writes the same question in a form MySQL can answer faster. QueryLens has eight rewrite rules: `SELECT *` to a column list, `YEAR()` and `DATE()` on a column to a range, moving arithmetic away from a column, removing `LOWER()`/`UPPER()` on a case-insensitive column, `OR` on one column to `IN`, `HAVING` to `WHERE`, and a correlated aggregate subquery to a join. Other findings are **warnings only** (for example a leading-wildcard `LIKE`, `NOT IN` with a subquery, a large `OFFSET`, a missing join condition).

**Equivalence checking** runs the original and the rewrite, compares the results (columns and rows), and reports **Same results on current data**, **Different results**, or **Check inconclusive** (a time limit or more than 20,000 rows). A match is **not a proof**; it holds on today's data.

> *Example:* "`WHERE YEAR(d) = 2022` and `WHERE d >= '2022-01-01' AND d < '2023-01-01'` ask the same thing for a DATE column. The second lets MySQL use an index on `d`."

## 6.7 Benchmarking, warm-up runs and repeated measurements

A **benchmark** measures two queries fairly:

- **Warm-up run:** one discarded run per query, so the first, cold run does not distort the result.
- **Measured runs:** 3 to 20 (default 5), **alternating** between the two queries so caching and load affect both equally.
- **Repeated measurements** give an average, a median and a spread (standard deviation), so noise can be judged.

Results differ between runs and machines because of caching, other programs, the data size and MySQL's choices. **A benchmark result describes this query, on this data, on this machine, today.**

## 6.8 Faster, slower and inconclusive

| Verdict (as shown) | Means |
|---|---|
| **Faster** | The change is more than 2.5 standard errors **and** at least 5% of the original average, in the faster direction |
| **Slower** | The same, in the slower direction. It is shown as Slower, never hidden. |
| **No clear difference** | The change is smaller than the noise or under 5%; no improvement can be claimed |
| **Not enough data** | Too few usable runs (for example runs timed out) |

> **Never claim a rewrite is faster unless the benchmark badge says Faster.** And never present a Slower or No clear difference result as a win. If asked, say: "The result is what the badge shows, on my machine, with this data."

## 6.9 The slow-query threshold and "at least"

The **threshold** is the time above which a query counts as slow (default 500 ms; you can set 1 ms to 1 hour on the Slow Queries page). A query is slow when its latest measured time is **strictly above** the threshold. If a query was **stopped by the 10-second limit**, QueryLens only knows it took **at least** that long, so it shows "at least N ms" (and "at least N×" over the threshold). Such a query is counted as slow when that lower bound exceeds the threshold, but it is left out of the Dashboard's average and slowest time.

## 6.10 Query history, dashboard metrics and their limitations

- **Query History** lists queries you ran, explained or analyzed in QueryLens. It is not the MySQL server's log.
- **Dashboard metrics** are computed from that history. They reflect only what QueryLens saw.
- **Limitations:** times come from different measurements (run, EXPLAIN ANALYZE, benchmark average); a query that was only explained has no time; one query on one data set on one machine says nothing about other data; index simulation does not measure the write cost or disk use; equivalence is checked, not proven. The full list is in `docs/known-limitations.md`.

---

# 7. Every implemented phase

**About the phase names.** The repository does not contain a list of phase names (the documents mention only Phase 1, 6, 9, 12, 13 and 14 in passing). The 14 phase titles below come from your own project brief. I matched each one to the code, pages and tests that implement it. Phases 1 to 9 are matched by content and by the repository's own references: code comments mention the "Phase 6 diagram", the "Phase 9 benchmark" and "Phase 12" additions; `docs/phase13-test-report.md` names Phase 13; and `docs/architecture.md` mentions the original Phase 1 design. If your brief names a phase differently, trust your brief.

| # | Phase | Main location |
|---|---|---|
| 1 | Requirements and Architecture | `docs/architecture.md`, folder layout |
| 2 | Environment Setup | `backend/`, `frontend/`, `database/`, System Status |
| 3 | Database Connection | Database Connection page, `routes/connections.py`, `routes/schema.py` |
| 4 | SQL Editor | SQL Query Editor page, `routes/query.py`, validator |
| 5 | Execution Plan Analyzer | Query Analysis page, `routes/analyze.py`, `plan_analyzer.py` |
| 6 | Visual Execution Plan | Execution Plan page, React Flow components |
| 7 | Index Recommendation Engine | Recommendations page (index part), `index_*` modules |
| 8 | SQL Optimization Engine | Recommendations page (rewrite part), `rewrite_rules.py`, `advisories.py` |
| 9 | Performance Benchmarking | Performance Comparison page, `benchmark_*` services |
| 10 | Query History and Dashboard | Query History and Dashboard pages |
| 11 | Slow Query Detection | Slow Queries page |
| 12 | Index Impact Simulator | Index Simulator page, `index_ddl.py` |
| 13 | Testing and Integration | `backend/tests`, `frontend/src/**/*.test.jsx`, `docs/phase13-test-report.md` |
| 14 | Documentation and Finalization | `README.md`, `docs/*.md` |

## Phase 1: Requirements and Architecture

| | |
|---|---|
| **Purpose** | Decide what QueryLens must do, which technologies to use and how the parts fit. |
| **What was implemented** | The architecture as built (React SPA, FastAPI, two MySQL databases, rule-based engine, no AI), the metadata design, the safety design and the folder structure. Written up in `docs/architecture.md`. |
| **Where it appears** | `docs/architecture.md` and the project layout (`backend/`, `frontend/`, `database/`, `docs/`). |
| **How to demonstrate** | Show the architecture diagram (Section 1.5) and the layout in VS Code's Explorer. |
| **Proof it works** | The running system follows it: two databases and two accounts; the System Status page checks both halves. |
| **Limits** | The document says that where the build differs from the original design, it follows the code. |

## Phase 2: Environment Setup

| | |
|---|---|
| **Purpose** | Make the project installable and runnable. |
| **What was implemented** | Backend virtual environment and `requirements.txt`; `backend/.env.example`; the MySQL accounts and databases (`database/setup_mysql_users.sql`); the metadata tables (`database/schema.sql`, `backend/scripts/init_meta.py`); the frontend (`package.json`, Vite config with the `/api` proxy); the health check. |
| **Where it appears** | System Status page; `GET /api/health`; `docs/installation.md`. |
| **How to demonstrate** | Start both servers (Section 2) and open System Status. |
| **Proof it works** | API `up`, metadata database `connected` (verified on this PC). |
| **Limits** | Tested on Windows only. `.env` holds a password, so it must not be committed (it is in `.gitignore`). |

## Phase 3: Database Connection

| | |
|---|---|
| **Purpose** | Connect to a MySQL database safely and browse its structure; provide the demo database. |
| **What was implemented** | Test, connect, disconnect and current-connection routes; the in-memory session store with opaque tokens; schema browsing from `information_schema`; the demo database (`database/sample_data.sql`, `verify_demo.sql`). |
| **Where it appears** | Database Connection page; `/api/connections/*` and `/api/schema/*`. |
| **How to demonstrate** | Step 2. |
| **Proof it works** | The green Connected bar, the six tables and the employee columns and indexes. |
| **Limits** | The password is never stored or returned; sessions are lost when the backend restarts; MySQL 8 only. |

## Phase 4: SQL Editor

| | |
|---|---|
| **Purpose** | Let the user write and run a query safely. |
| **What was implemented** | A CodeMirror editor with autocomplete from the real schema; parse (`/api/query/parse`) and execute (`/api/query/execute`); the SELECT-only validator; execution limits (10 s, 1,000 rows, read-only transaction); example queries. |
| **Where it appears** | SQL Query Editor page; `analyzers/sql_parser.py`, `validator.py`, `services/query_executor.py`. |
| **How to demonstrate** | Step 3, including the `SELECT SLEEP(5)` refusal with **Analyze**. |
| **Proof it works** | Result card with rows and wall-clock time; refused statements show reasons. |
| **Limits** | One `SELECT` at a time; no writes, DDL, locking reads, `INTO`, or functions such as `SLEEP`. |

## Phase 5: Execution Plan Analyzer

| | |
|---|---|
| **Purpose** | Explain how MySQL runs a query. |
| **What was implemented** | `EXPLAIN` and `EXPLAIN ANALYZE` routes; a plan analyzer that normalizes MySQL output into a node tree, badges, plain-English steps and findings; the confirmation gate for expensive `EXPLAIN ANALYZE` runs. |
| **Where it appears** | Query Analysis page; `/api/analyze/plan`, `/api/analyze/explain-analyze`; `analyzers/plan_analyzer.py`. |
| **How to demonstrate** | Step 4. |
| **Proof it works** | The estimate/measured badge, the four numbers and the access types. |
| **Limits** | `EXPLAIN ANALYZE` needs MySQL 8.0.18 or later and runs the query; estimates can be far from reality. |

## Phase 6: Visual Execution Plan

| | |
|---|---|
| **Purpose** | Show the plan as a diagram. |
| **What was implemented** | A React Flow diagram with node cards, an inspector panel and a legend, built from the same real plan. |
| **Where it appears** | Execution Plan page. |
| **How to demonstrate** | Step 5. |
| **Proof it works** | Click a node and see its numbers. |
| **Limits** | Nothing is drawn unless MySQL returns a plan; the diagram is tied to the query it was drawn for. |

## Phase 7: Index Recommendation Engine

| | |
|---|---|
| **Purpose** | Recommend indexes with reasons and drawbacks. |
| **What was implemented** | Index candidates from filters, joins, grouping and ordering; selectivity from read-only `COUNT` queries; existing-index checks; composite indexes; benefit estimate; drawbacks; approve, reject and reset. |
| **Where it appears** | Recommendations page (Index recommendations); `/api/recommendations/*`; `optimizers/index_candidates.py`, `index_recommender.py`, `index_stats.py`. |
| **How to demonstrate** | Step 6 Part A, plus DQ15. |
| **Proof it works** | A card with evidence, benefit (estimate), drawbacks and the `CREATE INDEX` statement; the Approved badge after approval. |
| **Limits** | Rule-based. Candidates are skipped, with a reason, when a table is tiny, an equal index exists or the condition matches too much. |

## Phase 8: SQL Optimization Engine

| | |
|---|---|
| **Purpose** | Suggest safe rewrites and warnings, and check equivalence. |
| **What was implemented** | Eight rewrite rules, nine advisories, validation of each rewrite with `EXPLAIN`, estimate comparison, and the equivalence check (same columns and rows, up to 20,000 rows). |
| **Where it appears** | Recommendations page (SQL rewrites and advice); `/api/optimizations/*`; `optimizers/rewrite_rules.py`, `advisories.py`; `services/optimization_service.py`. |
| **How to demonstrate** | Step 6 Part B, DQ6b, DQ14 and DQ16. |
| **Proof it works** | Rewrite card, equivalence badge "Same results on current data". |
| **Limits** | Only eight rewrites; equivalence is checked, not proven; large results make the check inconclusive. |

## Phase 9: Performance Benchmarking

| | |
|---|---|
| **Purpose** | Measure whether a rewrite is actually faster, honestly. |
| **What was implemented** | Warm-up plus 3 to 20 alternating measured runs, a 60-second cap, statistics (mean, median, standard deviation), the verdict rule (2.5 standard errors and 5%), charts and saved history. |
| **Where it appears** | Performance Comparison page; `/api/benchmarks/*`; `services/benchmark_service.py`, `benchmark_stats.py`, `benchmark_store.py`. |
| **How to demonstrate** | Step 7. |
| **Proof it works** | A verdict badge, graphs and a saved row under "Earlier benchmarks". |
| **Limits** | Needs an approved and verified rewrite; timing noise always applies; the verdict can be Slower or No clear difference, and QueryLens shows it as such. |

## Phase 10: Query History and Dashboard

| | |
|---|---|
| **Purpose** | Remember analyses and summarize them. |
| **What was implemented** | Saved query records with plan facts and times; search, filter, sort and pagination; a detail view; the dashboard totals, graphs and recent activity. |
| **Where it appears** | Query History and Dashboard pages; `/api/history`, `/api/history/filters`, `/api/history/{id}`, `/api/dashboard`. |
| **How to demonstrate** | Step 9 and Section 8. |
| **Proof it works** | Entries for the queries you ran; Dashboard totals that match them. |
| **Limits** | Only what QueryLens saw; some queries have no time. |

## Phase 11: Slow Query Detection

| | |
|---|---|
| **Purpose** | Find queries above a threshold and explain likely causes. |
| **What was implemented** | A configurable threshold (default 500 ms, stored in `app_settings`), the slow list with time source, "×" over threshold and "at least" for timed-out queries, possible causes from the saved plan, **Analyze again**, and **Re-measure**. |
| **Where it appears** | Slow Queries page; `/api/slow-queries`, `PUT /api/slow-queries/threshold`; `optimizers/slow_causes.py`. |
| **How to demonstrate** | Step 10 (and restore the threshold to 500). |
| **Proof it works** | The saved-threshold message; the list changes with the threshold; Re-measure updates the time. |
| **Limits** | Not a server-wide slow log; explained-only queries have no time; causes are possibilities. |

## Phase 12: Index Impact Simulator

| | |
|---|---|
| **Purpose** | Prove an index helps by creating it, measuring, and dropping it again. |
| **What was implemented** | Preview, create-and-measure, and drop; the single DDL path with two exact statement shapes (`ALGORITHM=INPLACE LOCK=NONE`); before/after measurement and plan comparison; same-results check; strict gates; confirmation dialogs. |
| **Where it appears** | Index Simulator page; `/api/simulator/*`; `services/index_ddl.py`, `simulator_service.py`. |
| **How to demonstrate** | Step 8. |
| **Proof it works** | The "index now exists" notice, the verdict, the before/after plan, and, after dropping, the original index list on Database Connection. |
| **Limits** | B-tree indexes on InnoDB tables of at most 5,000,000 estimated rows and 16 columns; write cost and disk space are not measured; before and after are not interleaved. |

## Phase 13: Testing and Integration

| | |
|---|---|
| **Purpose** | Test every layer and the whole flow. |
| **What was implemented** | 609 backend tests (including one end-to-end integration walk, a route safety matrix, route-error tests and value-type tests) and 246 frontend tests (every page and main component). Report in `docs/phase13-test-report.md`. |
| **Where it appears** | `backend/tests/`, `frontend/src/**/*.test.jsx`. |
| **How to demonstrate** | Run the commands in Section 11 (or show the report). |
| **Proof it works** | Verified by me: 609 backend tests collected; 246 frontend tests passed; build succeeded. From the report (not re-run by me): backend all passing with 95% line coverage. |
| **Limits** | No browser automation (pages are tested in jsdom with the API mocked); the automated tests do not use `querylens_demo`; no load testing; frontend coverage not measured. |

## Phase 14: Documentation and Finalization

| | |
|---|---|
| **Purpose** | Document the project so someone else can install and use it. |
| **What was implemented** | `README.md` and `docs/installation.md`, `user-guide.md`, `architecture.md`, `sample-queries.md`, `known-limitations.md`, `testing.md`, `phase13-test-report.md`. |
| **Where it appears** | The repository root and `docs/`. |
| **How to demonstrate** | Open the README and the `docs/` folder. |
| **Proof it works** | The documents' commands matched what I ran (startup, tests, build). |
| **Limits** | The README still says Phase 14 is "awaiting your review". |

---

# 8. Final dashboard demonstration

**Where:** sidebar, **Dashboard**. Page text: "A summary of the queries QueryLens has analyzed, computed from the saved history." Every figure is computed by the backend from the metadata database (`GET /api/dashboard`); nothing is typed in or estimated. It needs no connection to the demo database.

## 8.1 The controls

- **Database** dropdown: "All databases" or one database that appears in the history. Choosing one recomputes every figure for that database only.
- If nothing has been saved yet, the page says **"Nothing to show yet"** and links to the SQL Query Editor and Query Analysis.

## 8.2 The five cards

| Card | What it counts | Where the data comes from | How to explain it |
|---|---|---|---|
| **Queries analyzed** (with "N have a measured time") | Every saved query; and how many of them have a measured time | `query_history` rows | "Each query I ran, explained or analyzed. Only those I actually ran have a time." |
| **Average execution time** (with "slowest N ms") | Mean and maximum of the saved times, over queries that have a time | `query_history.actual_time_ms`, **excluding** queries stopped at the time limit (noted on the card) | "Only queries with a real measurement. A query that hit the limit has only a lower bound, so it is left out." |
| **Slow queries** (note: "Measured time above N ms") | Queries whose saved time is above the current threshold; the link goes to Slow Queries | `query_history` plus `app_settings.slow_threshold_ms` | "Same threshold as the Slow Queries page. Timed-out queries count when their lower bound is above it." |
| **Optimization recommendations** ("N index, N rewrite") | All saved suggestions, split by kind | `optimization_history` | "Everything QueryLens suggested, indexes and rewrites." |
| **Successful optimizations** ("out of N measured optimizations") | Rewrites and indexes whose **latest** result was clearly **Faster** | `performance_metrics`, latest per optimization | "Only counted if the latest benchmark or simulation was clearly faster. Slower or inconclusive never counts." |

## 8.3 Benchmark results

A row of badges: **Faster**, **Slower**, **No clear difference**, **Not enough data**, each with a count. Only the **latest** result of each rewrite or index counts. If nothing has been measured, the card says so and links to Performance Comparison and the Index Simulator.

## 8.4 Graphs

1. **Performance comparison** ("Average time of each benchmarked rewrite or simulated index (ms), latest result"): paired bars, one pair per benchmarked rewrite or simulated index (up to 8, newest first). For an index, the bars mean **before** and **after** the index. Hover for the verdict and "x% faster/slower". A "Show the numbers" section gives the table. If nothing was benchmarked: "Graphs appear after a rewrite is benchmarked."
2. **Saved queries by index usage**: four bars: **Full table scan**, **Uses an index**, **No index needed**, **Not known**. It comes from the latest saved plan of each query; queries that were never explained count as "Not known".
3. A line under the graphs: "Index recommendations: N proposed, N approved, N rejected, N applied." (Applied means QueryLens created the index and it still exists.)

## 8.5 Recent query analyses and the notes

- **Recent query analyses:** the 10 most recently analyzed queries, with database, execution time (and its source), index usage, last analyzed time and an **Open** link into Query History.
- **How these numbers are calculated:** the backend's own notes, such as "Averages include only queries with a measured time" and "A successful optimization is a rewrite benchmark or an index simulation whose latest result was clearly faster."

## 8.6 Cross-checking the Dashboard against the other pages

Do this live; it is the most convincing moment of the demonstration.

| Dashboard value | Cross-check on | How |
|---|---|---|
| Queries analyzed | **Query History** | The header line "N saved queries" with no filters equals the card (if the Dashboard's Database is "All databases"). |
| "N have a measured time" | Query History | Timing filter "Has a measured time" gives the same count. |
| Slow queries | **Slow Queries** | The card "N slow queries (over X ms)" equals the Dashboard value when both use the same threshold and database. |
| Optimization recommendations | Query History (details) and **Recommendations** | Each saved query's detail shows its recommendations; the total across queries equals the card. |
| Verdict badges and Successful optimizations | **Performance Comparison** and **Index Simulator** | Each page shows the latest verdict of each rewrite or index. The number of **Faster** results equals "Successful optimizations". |
| Graph bars | The same pages | The bars' numbers equal the "Numbers behind the graphs" for the latest results. |
| Index usage bars | Query History | The "Index usage" column of the saved queries: Full table scan, Uses an index, No index needed, Not known. |
| Recent analyses | Query History | The top 10 entries sorted by Last analyzed. |

## 8.7 What may be empty or vary

- **Empty:** a fresh metadata database shows "Nothing to show yet". Without any benchmark the Benchmark results card and the comparison graph are empty. The average shows "—" until a query with a time exists.
- **Varies:** every number depends on what you did, your machine and your database: timings, which queries are slow, verdicts, and counts that include earlier practice sessions.
- **Do not say:** "the average shows our optimizations improved performance". The average mixes different queries and measurement sources, and the Dashboard's own notes say so. Use the verdict badges and the comparison graph for improvement claims.

> **Say:** "Every number on this dashboard comes from the saved history. For example, the slow-query count equals the Slow Queries page because both use the same threshold, and a rewrite counts as successful only when its latest benchmark said clearly faster."

> **Fallback:** if the dashboard looks empty or odd, check the **Database** dropdown (a specific database may be selected), then compare with Query History. If the dashboard fails to load, check System Status (the metadata database may be unreachable).

---

# 9. Troubleshooting and safe fallback plan

## 9.1 Startup and connection

| Problem | What to do |
|---|---|
| Backend will not start | Read the last lines in terminal 1. Check you are in the `backend` folder and used `.\.venv\Scripts\python.exe`. If a table or column is reported missing, run `.\.venv\Scripts\python.exe scripts\init_meta.py`. |
| Frontend will not start | Run `npm install` once in `frontend`, then `npm run dev`. Check the port is free. |
| "Cannot reach the QueryLens API" | The backend is down. Start it again. |
| Metadata database unreachable | MySQL service stopped, or the password in `backend\.env` is wrong. Start `MySQL80`; fix the password privately; restart the backend. |
| "Access denied" on Connect | Wrong user, password or host. Use **Test connection** to read MySQL's message. Do not change MySQL permissions during the demonstration. |
| Connection works but no tables | The demo data is not loaded (`database\sample_data.sql`, as MySQL admin) or you chose the wrong database. |
| Pages say "Connect to a database first" after it worked | The backend was restarted (sessions are in memory). Connect again. |
| `EXPLAIN ANALYZE unavailable` badge | MySQL older than 8.0.18. Use **Explain plan** only. |

## 9.2 Data and measurement

| Problem | What to do |
|---|---|
| Empty Query History / Dashboard | Nothing has been run yet. Run DQ1 and DQ2 in the SQL Query Editor, DQ4 in Query Analysis. |
| Empty Slow Queries list | No saved query is above the threshold. Lower the threshold (note the original, restore it afterwards), or run a heavier query such as DQ8. |
| A query stops with "ran longer than the 10s limit" | The safety timeout. **Never raise it.** Narrow the query (add a filter, a smaller date range, or `LIMIT`). Use **Explain plan** only, which never runs the query. |
| No optimization recommendation produced | A valid result. The page says why ("No rewrite or warning applies", "No index is recommended for this query" and a list of candidates considered). Switch to a query that is documented to produce one (DQ4, DQ6b, DQ15). |
| Equivalence says "Check inconclusive" | The query timed out or returned over 20,000 rows. Use a narrower query (DQ6b). |
| Equivalence says "Different results" | Say the safety check worked; do not benchmark it. |
| Rewrite is Slower or No clear difference | Say exactly that. It is a real, honest result (the project's first real rewrite benchmark was also Slower). Then show that the index route is a separate lever (Step 8). |
| Missing benchmark results | The page lists the rewrite under "Not ready yet" with the reason; finish the equivalence check and approval. Or choose a rewrite that already has "earlier benchmarks". |
| Benchmark stopped early | It has a 60-second cap; the result states the number of runs used. Explain that. |
| Index Simulator refuses | Read the red message: it is a gate (permission, name already in use, an equal index exists, not InnoDB, row limit). Fix the cause (for example drop the leftover index) rather than working around it. |
| The Dashboard numbers do not match | Check the Database dropdown and the threshold, then re-read Section 8.6. |

## 9.3 If something goes wrong live

1. **Stay calm and say what you see.** "This is the safety limit working" or "this is the honest result" are true statements.
2. **Switch to a smaller query** from Section 5 rather than fighting a slow one.
3. **Use read-only pages** that do not need the demo database: Query History, Slow Queries (list), Dashboard, and saved results in Performance Comparison and Index Simulator all work from saved data without a connection.
4. **Fall back to the documentation.** `docs/user-guide.md`, `docs/sample-queries.md` and `docs/phase13-test-report.md` describe the same behaviour.
5. **Never** raise the timeout, change permissions or passwords, run SQL in MySQL Workbench to "fix" something live, or claim a result you did not see. If you cannot show a feature, say it exists, point to where it is in the code or documentation, and say you did not run it live.

## 9.4 How to keep the presentation honest

- Read the verdict badge aloud; do not interpret it.
- Say "estimate" for estimated rows and cost, and "measured" for times.
- Say "on this machine and this data".
- Say "same results on today's data", not "proven equivalent".
- If a number is not on the screen, do not quote it. This guide intentionally contains no timings.

---

# 10. Final presentation script

## 10.1 The 5 to 8 minute live demonstration

Prepare: servers running, logged in to `querylens_demo`, the employees table shown with no index on `department_id`, threshold at 500, `DQ4` in your clipboard.

**0:00 to 0:45: Introduction (no clicking)**

> "QueryLens helps explain why a MySQL query is slow and whether a suggested fix actually helps. It has a React front end, a FastAPI back end, and two MySQL databases: the demo data, and QueryLens' own history. It uses no AI; every suggestion comes from fixed rules over the real execution plan. It only runs one read-only SELECT at a time, with a 10-second limit."

**0:45 to 1:30: System Status and Connection**

Open **System Status**: "Both the API and QueryLens' own database are up." Open **Database Connection**, connect as `querylens_dev` (do not show the password), click `employees`: "Notice there is no index on `department_id`."

**1:30 to 2:30: Editor and safety**

Open **SQL Query Editor**, run DQ2 (the email lookup): "One row, fast." Type `SELECT SLEEP(5);` and click **Analyze**: "Refused before MySQL ever sees it. Only a single read-only SELECT passes."

**2:30 to 4:00: Plan**

Paste DQ4 in **Query Analysis**, click **Explain plan**: "This is an estimate; the query was not run. MySQL will read every employee row: Full table scan, access type ALL." Click **Run EXPLAIN ANALYZE** (confirm if asked): "Now it is measured." Show **Execution Plan** briefly as a diagram.

**4:00 to 5:15: Recommendation**

In **Recommendations**, click **Analyze query**: "An index on `employees(department_id)`, with the evidence from my data, the expected benefit labelled as an estimate, and the drawbacks: slower writes and disk space." Click **Approve**: "Only a record in QueryLens; nothing changes in the database."

**5:15 to 6:45: Index Simulator**

In **Index Simulator**, select the index, show the preview and the exact statement, click **Create index and measure**, confirm: "This is the only place QueryLens changes the database, after I approved and confirmed." Read the verdict aloud and show the plan before and after. Click **Drop index** and confirm: "Dropped. The database is back as it was."

**6:45 to 7:30: History, slow queries, dashboard**

Show **Query History** (the queries just run), then the **Dashboard**: "Queries analyzed, the slow-query count, recommendations, and the benchmark verdicts, all computed from the saved history. A result only counts as a success if its latest measurement was clearly faster."

**7:30 to 8:00: Close**

> "In short: QueryLens explains plans, recommends changes with reasons and drawbacks, verifies and measures them honestly, and tells you when a change does not help."

If time is short, drop the Execution Plan diagram and the Dashboard cross-checks. If you have more time, add the rewrite path (Step 6B and Step 7).

## 10.2 A longer explanation for detailed technical questions

**Architecture.** "A React single-page app talks to a FastAPI service through `/api`. The service uses SQLAlchemy and PyMySQL. It keeps two connections: the target database, whose credentials you type and which are held only in memory under an opaque token, and a metadata database with its own account. The routes are thin; the services do the work; the analyzers parse and validate SQL and normalize `EXPLAIN` output; the optimizers contain the rules."

**Safety.** "Every query is parsed with SQLGlot, and the validator checks the syntax tree, not the text: exactly one statement, root must be a SELECT, no `INTO`, no locking clauses, no executable comments, no `SLEEP` or `BENCHMARK` or file-reading functions. It runs in a read-only transaction with a server-side 10-second limit and a row cap. The only code that can change a structure is `index_ddl.py`, with two exact statement shapes built on the server from an approved recommendation, with strict gates and your explicit confirmation. A test classifies every route and checks that routes touching the database refuse without a connection."

**Rules.** "Eight rewrite rules, nine advisories, five index rules and eleven slow-query causes, all listed in `docs/architecture.md`. Rewrites are only shown after MySQL accepts them with EXPLAIN, and they are never claimed equivalent or faster until checked or measured."

**Equivalence.** "It fetches both queries up to 20,000 rows each and compares them as sets of rows; if there is an ORDER BY it also compares the order and reports it. If either query times out or is too large, the answer is inconclusive. A match is labelled 'same results on today's data', not proven."

**Benchmarking and the verdict.** "One discarded warm-up per query, then 3 to 20 measured runs, alternating between the two queries, capped at 60 seconds. It compares the means using the standard error of the difference and reports Faster or Slower only if the change is over 2.5 standard errors and at least 5% of the original average. Otherwise: No clear difference, or Not enough data. The thresholds are the project's own design choices."

**Index simulation.** "It checks the gates, measures the query as a baseline, creates the index with `ALGORITHM=INPLACE LOCK=NONE`, measures again, compares plans, checks that results are the same, and gives the same verdict. It does not measure write cost or disk space, and the before and after runs cannot be interleaved, so its evidence is weaker than the rewrite benchmark."

**Slow queries.** "A query is slow when its latest measured time is above a threshold stored in settings. A timed-out query is 'at least' the limit. A query that was only explained has no time and is never listed. Causes come from the saved plan and the query text and are possibilities, not diagnoses."

**Testing.** "609 backend tests and 246 frontend tests, with a 95% backend line coverage measured in the project's Phase 13 report. The backend tests use real MySQL inside the metadata database and create and drop their own throwaway tables. The frontend tests run in jsdom with the API mocked. There is no browser automation, and the automated tests do not use the demo database. I checked the real application by hand in the browser at each phase." *(Say this last sentence only if it is true for you; it comes from the project's documentation.)*

**Limitations.** "MySQL 8 only, English SQL `SELECT` only, rule-based so it misses improvements that need domain knowledge, no login (a single-user local tool), the API has no authentication so it must not be exposed to a network, timings are noisy, results describe one query on one data set."

## 10.3 Closing summary

**Contributions:** a single tool that connects plan reading, rule-based suggestions with reasons and drawbacks, equivalence checking, honest benchmarking, a safe and confirmed index experiment, history, slow-query detection and a dashboard, with safety built into every layer and 855 automated tests (609 backend, 246 frontend).

**Limitations:** measurements are noisy and describe one machine and one data set; suggestions are rule-based, with eight rewrite rules; equivalence is checked but not proven; the index simulator does not measure write cost; it supports MySQL 8 and a single `SELECT` at a time; it has no login and is for local development use only.

> **Say:** "QueryLens will tell you when your fix does not help. That honesty is the feature."

---

# 11. Verification checklist

Tick each item. Results marked "verified" are the ones I confirmed on 2026-11-03; re-check anything you intend to quote.

## 11.1 Starting the app

- [ ] MySQL service running: `Get-Service MySQL80` (verified Running on this PC).
- [ ] Backend: `cd backend` then `.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000` prints "Application startup complete" (verified).
- [ ] `http://127.0.0.1:8000/api/health` shows `metadata_db.ok: true` (verified).
- [ ] Frontend: `cd frontend` then `npm run dev` shows `http://localhost:5173/` (verified).
- [ ] System Status shows API `up` and metadata database `connected` (the API behind it was verified; the page itself was not opened by me).

## 11.2 Connecting to MySQL

- [ ] Database Connection with `querylens_dev` and `querylens_demo` connects (**not verified**: needs the password).
- [ ] Six tables listed; `employees` has no index on `department_id` (**not verified**).
- [ ] `verify_demo.sql` shows 20, 200000, 20000, 50000, 5000 and 500000 rows (**not verified**).

## 11.3 Each major page

- [ ] SQL Query Editor: DQ1 and DQ2 execute; `SELECT SLEEP(5);` with Analyze is refused.
- [ ] Query Analysis: DQ4 Explain plan shows "Estimate only"; EXPLAIN ANALYZE shows "Measured".
- [ ] Execution Plan: diagram draws; clicking a node shows details.
- [ ] Recommendations: DQ4 gives an index recommendation; Approve works.
- [ ] Recommendations: DQ6b gives the YEAR rewrite; Check equivalence gives a result; Approve works.
- [ ] Performance Comparison: the approved, verified rewrite is under "Ready to benchmark"; the benchmark gives a verdict.
- [ ] Index Simulator: preview works; create and measure works; **Drop index** works afterwards.
- [ ] Query History: your queries appear; search and filters work; a detail opens.
- [ ] Slow Queries: the threshold saves; the list updates; Analyze again and Re-measure work; the threshold is restored to 500.
- [ ] Dashboard: cards, graphs and recent analyses show.

(None of the page items above were run in a browser by me; they need the demo database and its password.)

## 11.4 Demo queries

- [ ] DQ1, DQ2, DQ3, DQ4: run and plans look as described in Section 5.
- [ ] Rewrite suggestions appear for DQ6b (verified offline to be produced by the project's rules), DQ5, DQ16.
- [ ] DQ14 shows the leading-wildcard advice (verified offline).
- [ ] DQ15 shows a composite recommendation (from the project's documentation; not verified).

## 11.5 History and Dashboard consistency

- [ ] Queries analyzed on the Dashboard equals the Query History total (same database filter).
- [ ] Slow queries on the Dashboard equals the Slow Queries total (same threshold).
- [ ] Faster results equals Successful optimizations.

## 11.6 Restoring settings

- [ ] Slow-query threshold back to 500.
- [ ] Any index created by the Index Simulator is dropped (check `employees` on Database Connection).
- [ ] Backend and frontend terminals stopped with Ctrl+C when finished.

## 11.7 Backend tests

From the `backend` folder:

```powershell
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m pytest -q --cov=app --cov-report=term-missing
```

- **Verified:** `pytest --collect-only` collected **609** tests (without running any, so no database was touched).
- **Not re-run by me:** the full run and the coverage. `docs/phase13-test-report.md` reports **609 passed and 95% line coverage** (4,288 statements, 202 not run by any test) on 2026-11-03. The full run takes roughly two minutes and needs MySQL and `backend\.env`; it uses only throwaway tables inside `querylens_meta`, drops them at the end, and removes the history rows it creates.
- If any database tests are **skipped** because `META_DB_USER` is not set, that is a skip, not a pass.

## 11.8 Frontend tests and production build

From the `frontend` folder:

```powershell
npx vitest run
npm run build
```

- **Verified:** `npx vitest run` gave **246 passed in 22 test files**, in about 40 seconds.
- **Verified:** the production build succeeded (I built into a temporary folder, using `npx vite build --outDir <folder>`, so your existing `frontend\dist` was not changed; `npm run build` itself writes `frontend\dist`). It printed the normal notice that some chunks are larger than 500 kB (the JavaScript bundle was about 1,282 kB before gzip). That is a size notice, not an error.
- **Not measured:** frontend test coverage (no coverage tool is installed).

---

# 12. Summary of files and unverified items

## Files created for this guide

| File | What it is |
|---|---|
| `docs/demonstration-guide/QueryLens_Project_Demonstration_Guide.md` | This guide, the editable source (Markdown) |
| `docs/demonstration-guide/QueryLens_Project_Demonstration_Guide.pdf` | The PDF built from it |
| `docs/demonstration-guide/images/querylens_architecture.svg` | The architecture diagram used in Section 1.5 |

Nothing else in the repository was changed: no application code, tests, database data, permissions, passwords, timeouts or settings.

## Items that could not be verified

1. The demo data and everything that needs the `querylens_dev` password (I do not have it and did not ask for it).
2. How each page looks and behaves in a browser, and every demo query's plan, timing and result. Page names, buttons and messages were read from the source code.
3. The full backend test pass and the 95% coverage (taken from the Phase 13 report).
4. Whether the YEAR rewrite's equivalence check and the benchmark finish within the limits on your machine, and what verdict a benchmark gives.
5. Which index name and expected-benefit level the recommendation shows for DQ4, and whether DQ9 and DQ15 produce the recommendations the project documentation describes.
6. The phase titles: taken from your own project brief, not from the repository.

If any of these matters for your demonstration, check it once privately before presenting.
