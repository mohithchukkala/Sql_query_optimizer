"""A timed-out equivalence check must stay inconclusive, say which query stopped, and never mark anything verified.

These tests need no database: the query fetch is replaced so each side can be made to hit the time limit.
"""
import pytest

from app.services import optimization_service
from app.services.query_executor import QueryFailed

ORIGINAL = "SELECT s.student_id FROM students s WHERE s.gpa > (SELECT AVG(gpa) FROM students WHERE department_id = s.department_id)"
SUGGESTED = (
    "SELECT s.student_id FROM students s JOIN (SELECT department_id AS k, AVG(gpa) AS v FROM students GROUP BY department_id) a "
    "ON a.k = s.department_id WHERE s.gpa > a.v"
)
TIMEOUT = QueryFailed("Query stopped: it ran longer than the 10s limit.", 3024)


@pytest.fixture
def harness(monkeypatch):
    calls, saved = [], []
    monkeypatch.setattr(optimization_service.optimization_store, "load_rewrite", lambda oid: {
        "database_name": "demo", "original_sql": ORIGINAL, "suggested_sql": SUGGESTED})
    monkeypatch.setattr(optimization_service, "check_database", lambda session, db: db)
    monkeypatch.setattr(optimization_service.optimization_store, "save_equivalence", lambda oid, result: saved.append(result))

    def install(slow):
        def fake_fetch(session, db, sql):
            label = "original" if sql == ORIGINAL else "suggested"
            calls.append(label)
            if label == slow:
                raise TIMEOUT
            return ["student_id"], [(1,), (2,)], False
        monkeypatch.setattr(optimization_service, "_fetch", fake_fetch)
        return calls, saved
    return install


def test_original_timing_out_is_inconclusive_and_the_rewrite_is_never_run(harness):
    calls, saved = harness(slow="original")
    result = optimization_service.verify_rewrite(object(), 1, confirm=True)
    assert result.status == "INCONCLUSIVE"
    assert calls == ["original"]
    assert "original query could not finish" in result.detail
    assert "10s limit" in result.detail
    assert "suggested rewrite was not run" in result.detail
    assert "will not raise the time limit" in result.detail
    assert saved == []


def test_rewrite_timing_out_is_inconclusive_and_says_the_rewrite_stopped(harness):
    calls, saved = harness(slow="suggested")
    result = optimization_service.verify_rewrite(object(), 1, confirm=True)
    assert result.status == "INCONCLUSIVE"
    assert calls == ["original", "suggested"]
    assert "suggested rewrite could not finish" in result.detail
    assert "was not run" not in result.detail
    assert saved == []


def test_a_timeout_never_produces_a_verified_result(harness):
    for slow in ("original", "suggested"):
        _, saved = harness(slow=slow)
        assert optimization_service.verify_rewrite(object(), 1, confirm=True).status != "VERIFIED"
        assert saved == []


def test_both_sides_finishing_is_still_compared_and_stored(harness):
    calls, saved = harness(slow=None)
    result = optimization_service.verify_rewrite(object(), 1, confirm=True)
    assert result.status == "VERIFIED"
    assert calls == ["original", "suggested"]
    assert [r.status for r in saved] == ["VERIFIED"]
