"""Pure tests (no database) for the simulator's wording and its same-results comparison."""
from types import SimpleNamespace

from app.services import benchmark_stats as stats
from app.services import simulator_service as sim

IDX = "idx_orders_customer_id"


def run(ms):
    return stats.run_stats(ms, [ms[0]])


def explain(before, after, rows_match=True, identical=True, used=True, note=None, stopped=False):
    v = stats.judge(before, after)
    if not rows_match or identical is False:
        v = stats.Verdict("insufficient_data", False, 0.0, 0.0, 0.0, None)
    return v, *sim.explain_index_result(v, run(before), run(after), IDX, len(before), rows_match, identical, used, note, stopped)


class TestWording:
    def test_faster_names_both_times_and_the_index_use(self):
        v, text, caveats = explain([100, 101, 99, 100, 102], [10, 10.1, 9.9, 10, 10.2])
        assert v.verdict == "faster" and "with the index" in text and "without it" in text and "faster" in text
        assert any(f"uses '{IDX}'" in c for c in caveats)

    def test_slower_says_slower_and_suggests_dropping_it(self):
        v, text, _ = explain([10, 10.1, 9.9, 10, 10.2], [20, 20.1, 19.9, 20, 20.2])
        assert v.verdict == "slower" and "SLOWER" in text and "dropping" in text and "faster" not in text.lower().replace("slower", "")

    def test_a_tiny_or_noisy_difference_is_never_called_faster(self):
        v, text, _ = explain([10, 10.4, 9.6, 10.2, 9.8], [9.9, 10.3, 9.7, 10.1, 9.9])
        assert v.verdict == "no_clear_difference" and "No improvement can be claimed" in text and "faster" not in text.split("No improvement")[0]

    def test_different_results_mean_no_speed_conclusion(self):
        v, text, _ = explain([10, 10, 10], [1, 1, 1], rows_match=False)
        assert v.verdict == "insufficient_data" and "different results" in text and "cannot be compared" in text
        v2, text2, _ = explain([10, 10, 10], [1, 1, 1], identical=False)
        assert v2.verdict == "insufficient_data" and "different results" in text2

    def test_too_few_runs_is_insufficient_not_a_verdict(self):
        v = stats.judge([10, 10], [1, 1])
        text, _ = sim.explain_index_result(v, run([10, 10]), run([1, 1]), IDX, 2, True, True, True, None, True)
        assert v.verdict == "insufficient_data" and "too slow to measure" in text

    def test_an_unused_index_is_called_out(self):
        _, _, caveats = explain([100, 101, 99, 100, 102], [10, 10.1, 9.9, 10, 10.2], used=False)
        assert any("did not choose the new index" in c for c in caveats)

    def test_unknown_plan_is_called_out(self):
        _, _, caveats = explain([10, 10.4, 9.6, 10.2, 9.8], [9.9, 10.3, 9.7, 10.1, 9.9], used=None)
        assert any("could not be read" in c for c in caveats)

    def test_every_result_carries_the_write_cost_and_not_interleaved_caveats(self):
        _, _, caveats = explain([10, 10.4, 9.6, 10.2, 9.8], [9.9, 10.3, 9.7, 10.1, 9.9])
        joined = " ".join(caveats)
        assert "NOT measured" in joined and "INSERT, UPDATE and DELETE" in joined and "not interleaved" in joined and "warm-up" in joined

    def test_budget_and_noise_caveats(self):
        _, _, caveats = explain([10, 40, 5, 60, 8], [10, 12, 9, 80, 5], stopped=True)
        joined = " ".join(caveats)
        assert "time budget" in joined and "noisy" in joined


class TestIndexUsed:
    def plan(self, *keys):
        return SimpleNamespace(tables=[SimpleNamespace(key=k) for k in keys])

    def test_matches_by_name_ignoring_case(self):
        assert sim.index_used(self.plan(IDX.upper()), IDX) is True
        assert sim.index_used(self.plan("PRIMARY", None), IDX) is False
        assert sim.index_used(None, IDX) is None


class TestSameResults:
    COLS = ["id", "amount"]

    def test_identical_rows_in_any_order(self):
        ok, note = sim.compare_before_after((self.COLS, [(1, 5), (2, 6)], False), (self.COLS, [(2, 6), (1, 5)], False),
                                             "SELECT id, amount FROM t", 2, 2)
        assert ok is True and "Same results" in note

    def test_different_values_are_reported_as_different(self):
        ok, note = sim.compare_before_after((self.COLS, [(1, 5)], False), (self.COLS, [(1, 7)], False), "SELECT id, amount FROM t", 1, 1)
        assert ok is False and "DIFFER" in note

    def test_different_columns_are_different(self):
        ok, _ = sim.compare_before_after((self.COLS, [(1, 5)], False), (["id", "x"], [(1, 5)], False), "SELECT id, amount FROM t", 1, 1)
        assert ok is False

    def test_order_is_compared_only_with_order_by(self):
        ok, note = sim.compare_before_after((self.COLS, [(1, 5), (2, 6)], False), (self.COLS, [(1, 5), (2, 6)], False),
                                             "SELECT id, amount FROM t ORDER BY id", 2, 2)
        assert ok is True and "same order" in note

    def test_a_result_over_the_cap_compares_only_counts_and_says_so(self):
        ok, note = sim.compare_before_after((self.COLS, [], True), (self.COLS, [], True), "SELECT id, amount FROM t", 50_000, 50_000)
        assert ok is None and "only the row counts were compared" in note and "50,000" in note

    def test_a_result_that_could_not_be_fetched_is_not_claimed_identical(self):
        ok, note = sim.compare_before_after(None, (self.COLS, [], False), "SELECT id FROM t", 1, 1)
        assert ok is None and "only the row counts were compared" in note
