"""The whole product path through the real FastAPI app on real MySQL, in the order a user walks it.

connect -> run a query -> read the plan -> get an index recommendation -> approve it -> simulate it (a REAL index is
created and measured) -> check that History, Slow Queries, the Dashboard and the benchmark list all agree -> drop the
index -> check that the decision and the saved result are what they should be.

The fixture table (qli_orders, 50,000 rows) lives in the metadata database only, never in the user's demo database, and
is dropped with its history rows at the end. Verdict-independent assertions: on a small table the index may come out
faster, slower or unclear, and the test must stay honest about whichever it is.
"""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.config import settings
from app.database.meta import get_meta_engine
from app.main import app

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
DB = settings.meta_db_name
client = TestClient(app)
DIGITS = " UNION ".join(f"SELECT {i} AS i" for i in range(10))
SQL = "SELECT id, amount FROM qli_orders WHERE customer_id = 7"


def clear_history():
    with get_meta_engine().begin() as c:
        c.execute(text("DELETE FROM query_history WHERE query_text LIKE :p"), {"p": "%qli\\_%"})


def live_indexes() -> set[str]:
    with get_meta_engine().connect() as c:
        rows = c.execute(text("SELECT DISTINCT INDEX_NAME FROM information_schema.STATISTICS "
                              "WHERE TABLE_SCHEMA = :d AND TABLE_NAME = 'qli_orders'"), {"d": DB}).scalars().all()
    return {r for r in rows if r != "PRIMARY"}


@pytest.fixture(scope="module")
def table():
    eng = get_meta_engine()
    clear_history()
    with eng.begin() as c:
        c.exec_driver_sql("DROP TABLE IF EXISTS qli_orders")
        c.exec_driver_sql("CREATE TABLE qli_orders (id INT AUTO_INCREMENT PRIMARY KEY, customer_id INT NOT NULL, "
                          "amount DECIMAL(10,2) NOT NULL)")
        c.exec_driver_sql(
            "INSERT INTO qli_orders (customer_id, amount) SELECT MOD(n, 2500), 10 + MOD(n * 37, 900) FROM "
            f"(SELECT b.i*10000 + c.i*1000 + d.i*100 + e.i*10 + f.i AS n FROM ({DIGITS}) b, ({DIGITS}) c, ({DIGITS}) d, "
            f"({DIGITS}) e, ({DIGITS}) f) t WHERE n < 50000")
        c.exec_driver_sql("ANALYZE TABLE qli_orders")
    yield
    clear_history()
    with eng.begin() as c:
        c.exec_driver_sql("DROP TABLE IF EXISTS qli_orders")


@pytest.fixture()
def token(table):
    for name in live_indexes():
        with get_meta_engine().begin() as c:
            c.exec_driver_sql(f"DROP INDEX `{name}` ON qli_orders")
    clear_history()
    t = client.post("/api/connections/connect", json={
        "host": settings.meta_db_host, "port": settings.meta_db_port, "username": settings.meta_db_user,
        "password": settings.meta_db_password, "database": DB}).json()["session_token"]
    yield t
    client.post("/api/connections/disconnect", headers={"X-Session-Token": t})
    for name in live_indexes():
        with get_meta_engine().begin() as c:
            c.exec_driver_sql(f"DROP INDEX `{name}` ON qli_orders")
    clear_history()


def test_the_whole_path_from_connection_to_drop(token):
    h = {"X-Session-Token": token}
    body = {"sql": SQL, "database": DB}

    # 1. connected, and the schema is visible
    assert client.get("/api/connections/current", headers=h).json()["database"] == DB
    assert "qli_orders" in [t["name"] for t in client.get("/api/schema/tables", headers=h).json()]

    # 2. run it, then read its plan: no index yet, so the plan must say it scans the table
    ran = client.post("/api/query/execute", json=body, headers=h)
    assert ran.status_code == 200 and ran.json()["row_count"] == 20
    plan = client.post("/api/analyze/plan", json=body, headers=h)
    assert plan.status_code == 200
    assert plan.json()["summary"]["full_table_scans"] == ["qli_orders"]

    # 3. an index recommendation for the filter column; nothing was created by asking
    recs = client.post("/api/recommendations/indexes", json=body, headers=h).json()["recommendations"]
    rec = next(r for r in recs if r["table"] == "qli_orders")
    assert rec["columns"][0]["name"] == "customer_id"
    assert live_indexes() == set()

    # 4. the simulator offers nothing until it is approved
    assert rec["id"] not in [c["optimization_id"] for c in client.get("/api/simulator/candidates").json()]
    assert client.post("/api/simulator/run", json={"optimization_id": rec["id"], "confirm": True}, headers=h).status_code == 409
    assert live_indexes() == set()

    # 5. approve, then preview and run
    assert client.post(f"/api/recommendations/{rec['id']}/decision", json={"decision": "APPROVED"}).status_code == 200
    preview = client.get(f"/api/simulator/preview?optimization_id={rec['id']}", headers=h).json()
    assert preview["create_statement"].startswith("CREATE INDEX") and "ALGORITHM=INPLACE LOCK=NONE" in preview["create_statement"]
    assert live_indexes() == set()
    assert client.post("/api/simulator/run", json={"optimization_id": rec["id"], "runs": 3}, headers=h).status_code == 409
    assert live_indexes() == set()  # no confirm, no index

    run = client.post("/api/simulator/run", json={"optimization_id": rec["id"], "confirm": True, "runs": 3}, headers=h)
    assert run.status_code == 200, run.text
    result = run.json()
    assert result["kind"] == "INDEX" and result["results_identical"] is True
    assert len(live_indexes()) == 1
    assert result["verdict"] in {"faster", "slower", "no_clear_difference", "insufficient_data"}
    assert result["original"]["full_table_scans"] == ["qli_orders"]  # the "before" side really was a table scan

    # 6. every screen agrees about it
    dash = client.get("/api/dashboard", params={"database": DB}).json()
    mine = [c for c in dash["comparisons"] if c["optimization_id"] == rec["id"]]
    assert len(mine) == 1 and mine[0]["kind"] == "INDEX" and mine[0]["verdict"] == result["verdict"]
    assert dash["totals"]["successful_optimizations"] == sum(1 for c in dash["comparisons"] if c["verdict"] == "faster")
    assert dash["totals"]["recommendations_by_status"].get("APPLIED", 0) >= 1

    hist = client.get("/api/history", params={"database": DB, "limit": 100}).json()
    item = next(i for i in hist["items"] if i["query_text"] == SQL)
    assert item["benchmark_count"] >= 1 and item["actual_time_source"] == "BENCHMARK"
    detail = client.get(f"/api/history/{item['query_id']}").json()
    opt = next(o for o in detail["optimizations"] if o["optimization_id"] == rec["id"])
    assert opt["status"] == "APPLIED" and opt["benchmarks"][0]["verdict"] == result["verdict"]
    assert client.get(f"/api/benchmarks/{result['id']}").json()["verdict"] == result["verdict"]

    # 7. an applied index cannot be re-decided by a stray click; only the simulator removes it
    assert client.post(f"/api/recommendations/{rec['id']}/decision", json={"decision": "REJECTED"}).status_code == 409
    assert client.post("/api/simulator/drop", json={"optimization_id": rec["id"]}, headers=h).status_code == 409
    assert len(live_indexes()) == 1

    # 8. drop it: the index goes, the decision returns to APPROVED and the measurement stays
    drop = client.post("/api/simulator/drop", json={"optimization_id": rec["id"], "confirm": True}, headers=h)
    assert drop.status_code == 200, drop.text
    assert live_indexes() == set()
    after = client.get(f"/api/history/{item['query_id']}").json()
    opt = next(o for o in after["optimizations"] if o["optimization_id"] == rec["id"])
    assert opt["status"] == "APPROVED" and len(opt["benchmarks"]) == 1
    assert client.get(f"/api/benchmarks/{result['id']}").json()["id"] == result["id"]
