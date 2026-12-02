"""Every route turns a failure below it into a plain, correct HTTP answer.

The services are replaced by functions that raise, so these tests need no particular data. They pin down the status
codes the pages rely on: 400 for a query or input the user can fix, 404 for something that is not there, 409 when a
confirmation or gate stops the request, 502 when the database connection itself failed. A DBAPIError must never leak
as a 500 or show raw driver text.
"""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import DBAPIError

from app.database.config import settings
from app.main import app
from app.routes import analyze, benchmarks, optimizations, query, recommendations, schema, simulator
from app.schemas.plan import Gate
from app.services import benchmark_service as bs
from app.services import optimization_service as os_
from app.services import optimization_store, plan_service, recommendation_store
from app.services import simulator_service as sim
from app.services.query_executor import QueryFailed, QueryRejected

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
client = TestClient(app)
SQL = {"sql": "SELECT 1", "database": settings.meta_db_name}


def db_error():
    return DBAPIError("SELECT secret_driver_text", {}, Exception("secret driver text"))


def gate():
    return Gate(estimated_rows_examined=9, threshold_rows=1, needs_confirmation=True, analyze_available=True, reason="costly")


@pytest.fixture()
def token():
    t = client.post("/api/connections/connect", json={
        "host": settings.meta_db_host, "port": settings.meta_db_port, "username": settings.meta_db_user,
        "password": settings.meta_db_password, "database": settings.meta_db_name}).json()["session_token"]
    yield t
    client.post("/api/connections/disconnect", headers={"X-Session-Token": t})


def raiser(exc):
    def fail(*args, **kwargs):
        raise exc
    return fail


# (method, url, body, module, attribute to replace, exception, expected status)
CASES = [
    ("post", "/api/query/execute", SQL, query, "execute_select", db_error(), 502),
    ("post", "/api/query/execute", SQL, query, "execute_select", QueryFailed("bad", 1064), 400),
    ("post", "/api/query/execute", SQL, query, "execute_select", ValueError("bad input"), 400),
    ("post", "/api/query/execute", SQL, query, "execute_select", QueryRejected(["Only SELECT"]), 400),
    ("post", "/api/analyze/plan", SQL, analyze, "explain_estimate", db_error(), 502),
    ("post", "/api/analyze/plan", SQL, analyze, "explain_estimate", QueryFailed("bad"), 400),
    ("post", "/api/analyze/plan", SQL, analyze, "explain_estimate", QueryRejected(["no"]), 400),
    ("post", "/api/analyze/explain-analyze", SQL, analyze, "explain_analyze", db_error(), 502),
    ("post", "/api/analyze/explain-analyze", SQL, analyze, "explain_analyze", plan_service.ConfirmationRequired(gate()), 409),
    ("post", "/api/analyze/explain-analyze", SQL, analyze, "explain_analyze", ValueError("bad"), 400),
    ("post", "/api/recommendations/indexes", SQL, recommendations, "analyze_for_indexes", db_error(), 502),
    ("post", "/api/recommendations/indexes", SQL, recommendations, "analyze_for_indexes", ValueError("bad"), 400),
    ("post", "/api/recommendations/indexes", SQL, recommendations, "analyze_for_indexes", QueryRejected(["no"]), 400),
    ("post", "/api/optimizations/analyze", SQL, optimizations.optimization_service, "analyze_rewrites", db_error(), 502),
    ("post", "/api/optimizations/analyze", SQL, optimizations.optimization_service, "analyze_rewrites", QueryFailed("bad"), 400),
    ("post", "/api/optimizations/analyze", SQL, optimizations.optimization_service, "analyze_rewrites", QueryRejected(["no"]), 400),
    ("post", "/api/optimizations/1/verify", {"confirm": True}, optimizations.optimization_service, "verify_rewrite", optimization_store.UnknownSuggestion(), 404),
    ("post", "/api/optimizations/1/verify", {"confirm": True}, optimizations.optimization_service, "verify_rewrite", os_.ConfirmationRequired("confirm"), 409),
    ("post", "/api/optimizations/1/verify", {"confirm": True}, optimizations.optimization_service, "verify_rewrite", db_error(), 502),
    ("post", "/api/optimizations/1/verify", {"confirm": True}, optimizations.optimization_service, "verify_rewrite", QueryRejected(["no"]), 400),
    ("post", "/api/optimizations/1/verify", {"confirm": True}, optimizations.optimization_service, "verify_rewrite", ValueError("bad"), 400),
    ("post", "/api/benchmarks/run", {"optimization_id": 1, "confirm": True}, benchmarks.benchmark_service, "run_benchmark", optimization_store.UnknownSuggestion(), 404),
    ("post", "/api/benchmarks/run", {"optimization_id": 1, "confirm": True}, benchmarks.benchmark_service, "run_benchmark", bs.BenchmarkNotAllowed("not_equal", "no"), 409),
    ("post", "/api/benchmarks/run", {"optimization_id": 1, "confirm": True}, benchmarks.benchmark_service, "run_benchmark", bs.ConfirmationRequired("Confirm first"), 409),
    ("post", "/api/benchmarks/run", {"optimization_id": 1, "confirm": True}, benchmarks.benchmark_service, "run_benchmark", QueryRejected(["no"]), 400),
    ("post", "/api/benchmarks/run", {"optimization_id": 1, "confirm": True}, benchmarks.benchmark_service, "run_benchmark", ValueError("bad"), 400),
    ("post", "/api/benchmarks/run", {"optimization_id": 1, "confirm": True}, benchmarks.benchmark_service, "run_benchmark", db_error(), 502),
    ("get", "/api/schema/databases", None, schema.schema_service, "list_databases", db_error(), 502),
    ("get", "/api/schema/tables", None, schema.schema_service, "list_tables", db_error(), 502),
    ("get", "/api/schema/tables/t", None, schema.schema_service, "table_detail", db_error(), 502),
    ("get", "/api/schema/tables", None, schema.schema_service, "resolve_database", ValueError("No database selected."), 400),
    ("get", "/api/simulator/preview?optimization_id=1", None, simulator.sim, "preview", db_error(), 502),
    ("get", "/api/simulator/preview?optimization_id=1", None, simulator.sim, "preview", recommendation_store.UnknownRecommendation(), 404),
    ("get", "/api/simulator/preview?optimization_id=1", None, simulator.sim, "preview", sim.SimulationBusy(), 409),
    ("get", "/api/simulator/preview?optimization_id=1", None, simulator.sim, "preview", ValueError("bad"), 400),
]


@pytest.mark.parametrize("method,url,body,module,attr,exc,status", CASES,
                         ids=[f"{c[1].split('?')[0]}-{c[5].__class__.__name__}-{c[6]}" for c in CASES])
def test_failures_become_the_right_http_answer(token, monkeypatch, method, url, body, module, attr, exc, status):
    monkeypatch.setattr(module, attr, raiser(exc))
    r = client.request(method.upper(), url, json=body, headers={"X-Session-Token": token})
    assert r.status_code == status, r.text[:300]
    assert "secret driver text" not in r.text and "SELECT secret_driver_text" not in r.text
    assert r.json()["detail"]


def test_a_confirmation_gate_says_what_to_confirm(token, monkeypatch):
    monkeypatch.setattr(analyze, "explain_analyze", raiser(plan_service.ConfirmationRequired(gate())))
    r = client.post("/api/analyze/explain-analyze", json=SQL, headers={"X-Session-Token": token})
    assert r.status_code == 409
    assert r.json()["requires_confirmation"] is True
    assert r.json()["gate"]["reason"] == "costly"
