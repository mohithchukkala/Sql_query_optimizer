"""Dashboard analytics computed from stored data only. Scoped to test databases ('qlh_dash...') so real history never interferes."""
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.config import settings
from app.database.meta import get_meta_engine
from app.main import app
from app.services import dashboard_service, history_store
from app.services.settings_service import get_int_setting

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import init_meta  # noqa: E402

pytestmark = pytest.mark.skipif(not settings.meta_db_user, reason="backend/.env not configured")
client = TestClient(app)
SESSION = SimpleNamespace(connection_id=None)
DB = "qlh_dash"
THRESHOLD = get_int_setting("slow_threshold_ms", 500)


@pytest.fixture(scope="module", autouse=True)
def tables():
    init_meta.main()


@pytest.fixture(autouse=True)
def cleanup():
    def wipe():
        with get_meta_engine().begin() as c:
            c.execute(text("DELETE FROM query_history WHERE database_name LIKE 'qlh!_%' ESCAPE '!'"))
    wipe()
    yield
    wipe()


def rec(sql, **kw):
    return history_store.record(SESSION, DB, sql, **kw)


def optimization(query_id, kind, status, title):
    with get_meta_engine().begin() as c:
        return int(c.execute(
            text("INSERT INTO optimization_history (query_id, kind, rule_code, original_sql, suggested_sql, explanation, status, details_json) "
                 "VALUES (:q, :k, 'QLH_TEST', 'SELECT 1', 'SELECT 1', 'because', :s, :d)"),
            {"q": query_id, "k": kind, "s": status, "d": json.dumps({"title": title})},
        ).lastrowid)


def benchmark(oid, orig, opt, verdict, improvement):
    with get_meta_engine().begin() as c:
        c.execute(
            text("INSERT INTO performance_metrics (optimization_id, runs, orig_avg_ms, opt_avg_ms, improvement_pct, details_json) "
                 "VALUES (:o, 5, :a, :b, :i, :d)"),
            {"o": oid, "a": orig, "b": opt, "i": improvement, "d": json.dumps({"verdict": verdict})},
        )


def seed():
    plan = lambda used, scan: {"est_cost": 1.0, "est_rows": 10, "used_index": used, "full_scan": scan}  # noqa: E731
    q_idx = rec("SELECT 1 AS qlh_a", plan_summary=plan(True, False), time_ms=THRESHOLD / 5, source="RUN")
    q_scan = rec("SELECT 2 AS qlh_b", plan_summary=plan(False, True), time_ms=THRESHOLD / 2, source="RUN")
    q_slow = rec("SELECT 3 AS qlh_c", plan_summary=plan(False, False), time_ms=THRESHOLD * 2, source="BENCHMARK")
    q_none = rec("SELECT 4 AS qlh_d")
    o_good = optimization(q_scan, "REWRITE", "APPROVED", "A rewrite that helped")
    benchmark(o_good, 50.0, 40.0, "slower", -25.0)       # an older result ...
    benchmark(o_good, 200.0, 20.0, "faster", 90.0)       # ... replaced by the latest one
    o_bad = optimization(q_slow, "REWRITE", "APPROVED", "A rewrite that hurt")
    benchmark(o_bad, 30.0, 12.0, "faster", 60.0)         # an older result ...
    benchmark(o_bad, 30.8, 156.0, "slower", -406.5)      # ... replaced by the latest one: slower
    optimization(q_idx, "INDEX", "PROPOSED", "Add an index")
    optimization(q_idx, "INDEX", "REJECTED", "Add another index")
    return SimpleNamespace(q_idx=q_idx, q_scan=q_scan, q_slow=q_slow, q_none=q_none, o_good=o_good, o_bad=o_bad)


def test_totals_are_computed_from_the_stored_queries():
    seed()
    t = dashboard_service.build(DB).totals
    assert t.queries_analyzed == 4 and t.queries_with_time == 3
    assert t.average_ms == pytest.approx((THRESHOLD / 5 + THRESHOLD / 2 + THRESHOLD * 2) / 3, rel=1e-3)
    assert t.max_ms == pytest.approx(THRESHOLD * 2, rel=1e-3)
    assert t.slow_threshold_ms == THRESHOLD and t.slow_queries == 1  # only the one above the threshold; the unmeasured one is not "fast"


def test_recommendations_are_counted_by_kind_and_status():
    seed()
    t = dashboard_service.build(DB).totals
    assert t.recommendations == 4
    assert t.recommendations_by_kind == {"INDEX": 2, "REWRITE": 2}
    assert t.recommendations_by_status == {"PROPOSED": 1, "APPROVED": 2, "REJECTED": 1, "APPLIED": 0}


def test_only_the_latest_benchmark_decides_and_a_slower_result_is_never_a_success():
    seed()
    t = dashboard_service.build(DB).totals
    assert t.optimizations_benchmarked == 2
    assert t.verdicts == {"faster": 1, "slower": 1, "no_clear_difference": 0, "insufficient_data": 0}
    assert t.successful_optimizations == 1  # the rewrite that was once faster but is now measured slower is not counted


def test_comparisons_show_the_slower_result_exactly_as_measured():
    s = seed()
    comparisons = dashboard_service.build(DB).comparisons
    assert [c.optimization_id for c in comparisons] == [s.o_bad, s.o_good]  # newest first
    bad = comparisons[0]
    assert (bad.original_mean_ms, bad.optimized_mean_ms, bad.improvement_pct, bad.verdict) == (30.8, 156.0, -406.5, "slower")
    assert bad.label == "A rewrite that hurt" and bad.runs == 5
    assert comparisons[1].verdict == "faster" and comparisons[1].optimized_mean_ms == 20.0


def test_index_usage_buckets_cover_every_query_exactly_once():
    seed()
    u = dashboard_service.build(DB).index_usage
    assert (u.full_table_scan, u.uses_index, u.neither, u.unknown) == (1, 1, 1, 1)
    assert u.full_table_scan + u.uses_index + u.neither + u.unknown == 4
    assert u.index_recommendations_by_status == {"PROPOSED": 1, "APPROVED": 0, "REJECTED": 1, "APPLIED": 0}


def test_recent_analyses_are_newest_first_and_carry_their_time_source():
    s = seed()
    recent = dashboard_service.build(DB).recent
    assert [r.query_id for r in recent] == [s.q_none, s.q_slow, s.q_scan, s.q_idx]
    assert recent[1].actual_time_source == "BENCHMARK" and recent[0].actual_time_ms is None


def test_recent_list_is_capped_at_ten():
    for i in range(14):
        rec(f"SELECT {i} AS qlh_many")
    d = dashboard_service.build(DB)
    assert d.totals.queries_analyzed == 14 and len(d.recent) == dashboard_service.RECENT_LIMIT


def test_an_empty_scope_shows_zeros_and_no_invented_values():
    d = dashboard_service.build("qlh_dash_nothing")
    t = d.totals
    assert t.queries_analyzed == 0 and t.queries_with_time == 0 and t.average_ms is None and t.max_ms is None
    assert t.slow_queries == 0 and t.recommendations == 0 and t.successful_optimizations == 0
    assert d.recent == [] and d.comparisons == []
    assert d.index_usage.full_table_scan == d.index_usage.uses_index == d.index_usage.neither == d.index_usage.unknown == 0
    assert d.notes


def test_the_numbers_follow_the_data():
    seed()
    before = dashboard_service.build(DB).totals
    rec("SELECT 5 AS qlh_e", time_ms=THRESHOLD * 3, source="RUN")
    after = dashboard_service.build(DB).totals
    assert after.queries_analyzed == before.queries_analyzed + 1 and after.slow_queries == before.slow_queries + 1
    assert after.average_ms != before.average_ms


def test_the_whole_database_view_includes_at_least_the_scoped_data():
    seed()
    assert dashboard_service.build(None).totals.queries_analyzed >= 4


def test_the_dashboard_api_returns_the_same_numbers_without_a_connection():
    seed()
    body = client.get("/api/dashboard", params={"database": DB}).json()
    assert body["database"] == DB and body["totals"]["queries_analyzed"] == 4
    assert body["totals"]["successful_optimizations"] == 1 and len(body["comparisons"]) == 2
    assert settings.meta_db_password not in json.dumps(body)
