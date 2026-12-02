"""Benchmark statistics, verdicts and round orchestration (pure logic with a fake executor and fake clock)."""
import statistics

import pytest

from app.services import benchmark_stats as bs
from app.services.benchmark_service import run_rounds


# ---- statistics -------------------------------------------------------------------------------------

def test_run_stats_values():
    s = bs.run_stats([10.0, 12.0, 14.0, 16.0], [50.0])
    assert s.mean_ms == 13.0 and s.median_ms == 13.0 and s.min_ms == 10.0 and s.max_ms == 16.0
    assert s.stdev_ms == pytest.approx(statistics.stdev([10, 12, 14, 16]), abs=0.001)
    assert s.cv_pct == pytest.approx(s.stdev_ms / 13 * 100, abs=0.1)
    assert s.warmup_ms == [50.0] and len(s.runs_ms) == 4  # warm-up kept for display, not in the statistics


def test_warmup_does_not_change_the_statistics():
    assert bs.run_stats([10, 10, 10], [999.0]).mean_ms == 10.0


def test_single_run_has_zero_spread():
    s = bs.run_stats([7.0], [])
    assert s.stdev_ms == 0.0 and s.cv_pct == 0.0


def test_no_measured_runs_reports_nothing_instead_of_inventing_numbers():
    s = bs.run_stats([], [12.0])
    assert s.runs_ms == [] and s.mean_ms == 0.0 and s.warmup_ms == [12.0]


def test_improvement_percentage_sign_and_value():
    assert bs.improvement_pct(1800, 300) == 83.3          # the example from the project brief
    assert bs.improvement_pct(100, 150) == -50.0           # slower is negative
    assert bs.improvement_pct(100, 100) == 0.0
    assert bs.improvement_pct(0, 5) == 0.0                 # no division by zero


# ---- verdicts ---------------------------------------------------------------------------------------------

def test_clearly_faster():
    v = bs.judge([100, 102, 98, 101, 99], [10, 11, 9, 10, 10])
    assert v.verdict == "faster" and v.significant
    assert v.improvement_pct == pytest.approx(90.0, abs=0.1) and v.speedup == 10.0 and v.delta_ms == 90.0


def test_clearly_slower():
    v = bs.judge([10, 11, 9, 10, 10], [100, 102, 98, 101, 99])
    assert v.verdict == "slower" and v.improvement_pct < 0 and v.speedup < 1


def test_identical_timings_are_not_a_difference():
    v = bs.judge([10, 10, 10, 10, 10], [10, 10, 10, 10, 10])
    assert v.verdict == "no_clear_difference" and not v.significant and v.improvement_pct == 0.0


def test_a_difference_inside_the_noise_is_not_claimed():
    noisy_a = [100, 50, 150, 80, 120]   # mean 100
    noisy_b = [95, 45, 140, 85, 110]    # mean 95: a 5% gap, but the runs vary by ~40%
    v = bs.judge(noisy_a, noisy_b)
    assert v.verdict == "no_clear_difference"
    assert v.improvement_pct == 5.0     # the number is still reported honestly, it just is not called an improvement


def test_a_consistent_but_tiny_difference_is_not_claimed():
    v = bs.judge([100, 100.1, 99.9, 100, 100], [98, 98.1, 97.9, 98, 98])  # 2% faster, very steady
    assert v.verdict == "no_clear_difference"


def test_zero_variance_with_a_real_gap_is_a_difference():
    assert bs.judge([100, 100, 100], [50, 50, 50]).verdict == "faster"
    assert bs.judge([100, 100, 100], [100, 100, 100]).verdict == "no_clear_difference"


def test_too_few_rounds_gives_no_verdict():
    v = bs.judge([100, 100], [1, 1])
    assert v.verdict == "insufficient_data" and not v.significant and v.speedup is None


def test_median_improvement_resists_one_outlier():
    original = [100, 100, 100, 100, 900]   # one slow outlier
    optimized = [50, 50, 50, 50, 50]
    v = bs.judge(original, optimized)
    assert v.median_improvement_pct == 50.0 and v.improvement_pct > 50


# ---- explanations ------------------------------------------------------------------------------------------

def explain(verdict, orig, opt, rows_match=True, est=(None, None), warmup=1, runs=5):
    v = bs.judge(orig, opt)
    assert v.verdict == verdict, v
    return bs.explain_result(v, bs.run_stats(orig, [1]), bs.run_stats(opt, [1]), rows_match, est[0], est[1], runs, warmup)


def test_faster_explanation_states_the_numbers_and_the_noise_check():
    text, _ = explain("faster", [100, 102, 98, 101, 99], [10, 11, 9, 10, 10])
    assert "90% faster" in text and "10x" in text and "unlikely to be chance" in text


def test_slower_explanation_is_blunt():
    text, _ = explain("slower", [10, 11, 9, 10, 10], [100, 102, 98, 101, 99])
    assert "SLOWER" in text and "did not help" in text


def test_no_difference_explanation_says_no_improvement_can_be_claimed():
    text, _ = explain("no_clear_difference", [10, 10, 10, 10, 10], [10, 10, 10, 10, 10])
    assert "No improvement can be claimed" in text and "readability" in text
    assert "faster" not in text.lower().replace("is faster", "")  # never hints at a gain


def test_caveats_explain_caching_and_limits():
    _, caveats = explain("faster", [100, 102, 98, 101, 99], [10, 11, 9, 10, 10])
    joined = " ".join(caveats)
    assert "warm-up" in joined and "buffer pool" in joined and "cold start" in joined
    assert "not guarantees" in joined


def test_no_warmup_is_called_out():
    _, caveats = explain("faster", [100, 102, 98, 101, 99], [10, 11, 9, 10, 10], warmup=0)
    assert any("cold-cache" in c for c in caveats)


def test_noisy_and_tiny_timings_are_flagged():
    _, noisy = explain("no_clear_difference", [100, 50, 150, 80, 120], [95, 45, 140, 85, 110])
    assert any("noisy" in c for c in noisy)
    _, tiny = explain("no_clear_difference", [1, 1, 1, 1, 1], [1, 1, 1, 1, 1])
    assert any("few milliseconds" in c for c in tiny)


def test_different_row_counts_make_the_comparison_unfair():
    _, caveats = explain("faster", [100, 102, 98, 101, 99], [10, 11, 9, 10, 10], rows_match=False)
    assert any("not like-for-like" in c for c in caveats)


def test_optimizer_estimates_are_not_trusted_over_measurements():
    _, c1 = explain("no_clear_difference", [10] * 5, [10] * 5, est=(200_000, 1_000))
    assert any("Estimates are guesses" in c for c in c1)
    _, c2 = explain("faster", [100, 102, 98, 101, 99], [10, 11, 9, 10, 10], est=(1_000, 1_000))
    assert any("did not predict" in c for c in c2)


# ---- orchestration -----------------------------------------------------------------------------------------

class FakeRun:
    """Stands in for the database: every execute advances a fake clock and returns scripted times."""

    def __init__(self, times, step_s=0.0, rows=None):
        self.times = {k: list(v) for k, v in times.items()}
        self.calls = []
        self.now = 0.0
        self.step = step_s
        self.rows = rows or {"A": 10, "B": 10}

    def execute(self, sql):
        self.calls.append(sql)
        self.now += self.step
        return self.times[sql].pop(0), self.rows[sql_key(sql)]

    def clock(self):
        return self.now


def sql_key(sql):
    return "A" if sql == "A" else "B"


def test_rounds_warm_up_first_then_alternate_the_order():
    fake = FakeRun({"A": [90, 1, 2, 3, 4], "B": [80, 5, 6, 7, 8]})
    out = run_rounds(fake.execute, "A", "B", runs=4, warmup=1, budget_s=60, clock=fake.clock)
    assert out.order == ["warmup-original", "warmup-optimized",
                         "original", "optimized", "optimized", "original", "original", "optimized", "optimized", "original"]
    assert out.warmup_original == [90] and out.warmup_optimized == [80]
    assert out.original_ms == [1, 2, 3, 4] and out.optimized_ms == [5, 6, 7, 8]  # warm-up never mixed into measured runs
    assert not out.stopped_early


def test_no_warmup_when_zero():
    fake = FakeRun({"A": [1, 2, 3], "B": [4, 5, 6]})
    out = run_rounds(fake.execute, "A", "B", runs=3, warmup=0, budget_s=60, clock=fake.clock)
    assert out.warmup_original == [] and len(out.original_ms) == 3


def test_time_budget_stops_after_a_whole_round_never_mid_round():
    fake = FakeRun({"A": [1] * 20, "B": [1] * 20}, step_s=10)
    out = run_rounds(fake.execute, "A", "B", runs=10, warmup=1, budget_s=25, clock=fake.clock)
    assert out.stopped_early
    assert len(out.original_ms) == len(out.optimized_ms) == 1  # equal numbers of runs on both sides


def test_rows_are_tracked_per_side():
    fake = FakeRun({"A": [1, 1, 1], "B": [1, 1, 1]}, rows={"A": 1000, "B": 250})
    out = run_rounds(fake.execute, "A", "B", runs=3, warmup=0, budget_s=60, clock=fake.clock)
    assert (out.rows_original, out.rows_optimized) == (1000, 250)


def test_every_scripted_time_is_used_exactly_once():
    fake = FakeRun({"A": [1, 2, 3, 4], "B": [5, 6, 7, 8]})
    run_rounds(fake.execute, "A", "B", runs=3, warmup=1, budget_s=60, clock=fake.clock)
    assert fake.times == {"A": [], "B": []} and len(fake.calls) == 8
