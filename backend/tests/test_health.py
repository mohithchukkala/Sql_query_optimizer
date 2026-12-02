from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_endpoint_reports_api_up():
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["api"] == "up"
    assert "metadata_db" in body


def test_health_never_exposes_password():
    assert "password" not in client.get("/api/health").text.lower()
