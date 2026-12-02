# Installation

These steps were written for Windows, which is what QueryLens was built and tested on. Commands use `cmd` or PowerShell
syntax.

## Prerequisites

| Tool | Version used | Notes |
|---|---|---|
| MySQL Server | 8.0.46 | **8.0.18 or later is required for `EXPLAIN ANALYZE`.** On an older 8.0 server QueryLens still works but disables `EXPLAIN ANALYZE` and tells you so on the Connection page. |
| Python | 3.12.10 | The `backend/requirements.txt` file does not pin a version; 3.12 is what was tested. |
| Node.js and npm | 24.14.0 and 11.9.0 | Used for the Vite dev server and the build. |

The MySQL command-line client is assumed to be at `C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe`. Adjust the
path if yours differs.

## 1. The two MySQL accounts

QueryLens uses two accounts so that a mistake in one cannot damage the other's data. `database/setup_mysql_users.sql`
creates both, plus the two databases `querylens_meta` and `querylens_demo`.

| Account | Rights | Used for |
|---|---|---|
| `querylens_app` | everything on `querylens_meta` only | QueryLens' own history, settings and results. It is configured in `backend/.env`. It **cannot read** `querylens_demo`. |
| `querylens_dev` | `SELECT, INDEX` on `querylens_demo` only | The account you type into the **Database Connection** page. `SELECT` runs queries; `INDEX` is exactly what the Index Impact Simulator needs to create and drop an index, and nothing more. |

1. Open `database/setup_mysql_users.sql` and replace the two placeholder passwords with your own.
2. Run it as the MySQL administrator (you are asked for the root password):

   ```
   "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < database/setup_mysql_users.sql
   ```

If `querylens_dev` ever gets extra privileges, `database/restore_dev_privileges.sql` (run as root) puts it back to
`SELECT, INDEX` and prints the resulting grants.

## 2. The backend

```
cd backend
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
copy .env.example .env
```

Edit `backend/.env`. It is listed in `.gitignore`; never commit it.

| Setting | Meaning | Default in `.env.example` |
|---|---|---|
| `META_DB_HOST`, `META_DB_PORT` | Where the metadata database runs | `127.0.0.1`, `3306` |
| `META_DB_USER` | The metadata account | `querylens_app` |
| `META_DB_PASSWORD` | Its password (the one you chose in step 1) | blank: you must fill it in |
| `META_DB_NAME` | The metadata database | `querylens_meta` |
| `QUERY_TIMEOUT_SECONDS` | Time limit for every query QueryLens runs against your database | `10` |
| `MAX_RESULT_ROWS` | Row cap for query results | `1000` |
| `CORS_ORIGINS` | Browser origins allowed to call the API | `http://localhost:5173` |

Then create the metadata tables. The script is safe to run again, and it adds any column a newer version needs:

```
cd backend
.venv\Scripts\python scripts\init_meta.py
```

## 3. The demo data (optional but recommended)

`database/sample_data.sql` builds six tables in `querylens_demo` with deterministic generated data: departments (20 rows),
employees (200,000), students (20,000), customers (50,000), products (5,000) and orders (500,000). It also drops and
rebuilds those tables if they already exist, **inside `querylens_demo` only**. Run it as the administrator, because
`querylens_dev` has no `CREATE` or `INSERT` rights. Loading takes a while:

```
"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < database/sample_data.sql
```

The demo deliberately leaves some columns without an index (for example `employees.department_id` and
`orders.customer_id`) so that there is something for QueryLens to recommend.

To check the load, run this as `querylens_dev`. It only reads, and it also proves that account's `SELECT` access. The
expected counts are written at the top of the file:

```
"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u querylens_dev -p querylens_demo -t < database\verify_demo.sql
```

You can also point QueryLens at any other MySQL database you have a read account for. Use a **development** database: the
Index Impact Simulator creates a real index in the database you connect to, if you ask it to.

## 4. The frontend

```
cd frontend
npm install
```

## 5. Run

Start the two servers in two terminals:

```
cd backend  && .venv\Scripts\python -m uvicorn app.main:app --reload --port 8000
cd frontend && npm run dev
```

Open http://localhost:5173. The frontend proxies every `/api` call to `http://127.0.0.1:8000` (see
`frontend/vite.config.js`), so there is nothing else to configure. The generated API reference is at
http://127.0.0.1:8000/docs.

Check it worked:

1. **System Status** (the first page) should show the API as `up` and the metadata database as connected, with its MySQL
   version.
2. On **Database Connection**, enter host `127.0.0.1`, port `3306`, user `querylens_dev`, its password and database
   `querylens_demo`, then **Connect**. The tables from the demo data should appear.

After you change backend code, restart the backend: `--reload` does not always pick up every change on Windows.

## 6. A production build of the frontend

```
cd frontend
npm run build
```

This writes `frontend/dist/`. The build prints a warning that some chunks are larger than 500 kB; it is only a size
notice. `npm run preview` serves the build locally.

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| System Status says **Cannot reach the QueryLens API** | The backend is not running, or is on another port. Start it as in step 5. |
| System Status says the metadata database is **unreachable** with an access-denied message | `META_DB_PASSWORD` in `backend/.env` is wrong, or `setup_mysql_users.sql` was not run. |
| The backend fails at start or a page reports a missing table or column | Run `scripts\init_meta.py` again (step 2). |
| Connect fails with access denied | The account, password or host is wrong. **Test connection** shows MySQL's message without connecting. |
| The Connection page shows **EXPLAIN ANALYZE unavailable** | The server is older than 8.0.18. Plain `EXPLAIN` still works. |
| A query stops with "ran longer than the 10s limit" | This is the safety timeout working. Narrow the query. Do not raise `QUERY_TIMEOUT_SECONDS` to make it pass. |
| The browser blocks the API call (CORS) | Open the app at the address listed in `CORS_ORIGINS`, or add your address there and restart the backend. |
| The Index Simulator says "permission denied" | The account you connected with lacks the `INDEX` privilege. Use `querylens_dev`, or run `restore_dev_privileges.sql`. |
| `mysql` is not found | Use the full path to `mysql.exe`, or add the MySQL `bin` folder to `PATH`. |
