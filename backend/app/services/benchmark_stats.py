"""Pure statistics and verdict logic for benchmarks. No database, no clock: easy to test exactly.

Conventions
  * times are wall-clock milliseconds
  * improvement % = (original mean - optimized mean) / original mean * 100  (positive = optimized is faster)
  * a difference only counts as real if it is both large relative to the run-to-run noise AND at least
    MIN_RELATIVE_CHANGE of the original time; otherwise the verdict is "no clear difference"
"""
import math
import statistics
from dataclasses import dataclass

from app.schemas.benchmark import RunStats

MIN_RELATIVE_CHANGE = 0.05      # smaller changes than 5% are never reported as faster/slower
NOISE_MULTIPLE = 2.5            # the difference must exceed this many standard errors
HIGH_VARIABILITY_CV = 25.0      # percent
MIN_ROUNDS = 3


def run_stats(runs_ms: list[float], warmup_ms: list[float]) -> RunStats:
    n = len(runs_ms)
    if n == 0:  # e.g. the time budget ran out during warm-up: report that nothing was measured instead of inventing numbers
        return RunStats(runs_ms=[], warmup_ms=[round(x, 3) for x in warmup_ms], mean_ms=0.0, median_ms=0.0, min_ms=0.0,
                        max_ms=0.0, stdev_ms=0.0, cv_pct=0.0)
    mean = statistics.fmean(runs_ms)
    stdev = statistics.stdev(runs_ms) if n > 1 else 0.0
    return RunStats(
        runs_ms=[round(x, 3) for x in runs_ms],
        warmup_ms=[round(x, 3) for x in warmup_ms],
        mean_ms=round(mean, 3),
        median_ms=round(statistics.median(runs_ms), 3),
        min_ms=round(min(runs_ms), 3),
        max_ms=round(max(runs_ms), 3),
        stdev_ms=round(stdev, 3),
        cv_pct=round(stdev / mean * 100, 1) if mean else 0.0,
    )


def improvement_pct(original: float, optimized: float) -> float:
    return round((original - optimized) / original * 100, 1) if original else 0.0


@dataclass
class Verdict:
    verdict: str          # faster | slower | no_clear_difference | insufficient_data
    significant: bool
    delta_ms: float
    improvement_pct: float
    median_improvement_pct: float
    speedup: float | None


def judge(original: list[float], optimized: list[float]) -> Verdict:
    """Compare two sets of measured runs. Needs the same number of runs on each side (interleaved rounds)."""
    n = min(len(original), len(optimized))
    if n < MIN_ROUNDS:
        return Verdict("insufficient_data", False, 0.0, 0.0, 0.0, None)
    mo, mp = statistics.fmean(original), statistics.fmean(optimized)
    delta = mo - mp
    so, sp = statistics.stdev(original), statistics.stdev(optimized)
    se = math.sqrt(so ** 2 / len(original) + sp ** 2 / len(optimized))
    relative = abs(delta) / mo if mo else 0.0
    beyond_noise = abs(delta) > NOISE_MULTIPLE * se if se > 0 else delta != 0
    significant = bool(beyond_noise and relative >= MIN_RELATIVE_CHANGE)
    verdict = "no_clear_difference"
    if significant:
        verdict = "faster" if delta > 0 else "slower"
    med = improvement_pct(statistics.median(original), statistics.median(optimized))
    return Verdict(
        verdict, significant, round(delta, 3), improvement_pct(mo, mp), med,
        round(mo / mp, 2) if mp else None,
    )


def explain_result(
    v: Verdict, orig: RunStats, opt: RunStats, rows_match: bool, est_orig: int | None, est_opt: int | None,
    runs: int, warmup: int,
) -> tuple[str, list[str]]:
    """Plain-English explanation and caveats. Never claims more than the measurements support."""
    caveats: list[str] = []
    if v.verdict == "insufficient_data":
        text = ("The queries were too slow to benchmark reliably within the time budget, so fewer than "
                f"{MIN_ROUNDS} complete rounds were measured. No conclusion is drawn.")
    elif v.verdict == "faster":
        text = (f"Over {runs} measured runs the optimized query averaged {opt.mean_ms:g} ms against {orig.mean_ms:g} ms "
                f"for the original: {v.improvement_pct:g}% faster ({v.speedup:g}x). The difference is larger than the "
                "run-to-run variation, so it is unlikely to be chance.")
    elif v.verdict == "slower":
        text = (f"Over {runs} measured runs the optimized query averaged {opt.mean_ms:g} ms against {orig.mean_ms:g} ms "
                f"for the original: {abs(v.improvement_pct):g}% SLOWER. This rewrite did not help on this data; "
                "do not use it for speed.")
    else:
        text = (f"No improvement can be claimed. The averages were {orig.mean_ms:g} ms (original) and {opt.mean_ms:g} ms "
                f"(optimized), a difference of {abs(v.delta_ms):g} ms, which is within the normal run-to-run variation "
                f"(spread {orig.stdev_ms:g} ms and {opt.stdev_ms:g} ms) or under {MIN_RELATIVE_CHANGE * 100:g}%. "
                "The two queries performed the same for practical purposes. Rewrites such as listing columns or "
                "OR-to-IN usually change readability, not speed, unless an index makes the difference.")
    if warmup:
        caveats.append(
            f"{warmup} warm-up run(s) per query were executed first and discarded, so MySQL's buffer pool was warm for the "
            "measured runs. A cold start (first run after a restart) would be slower for both queries."
        )
    else:
        caveats.append("No warm-up run was used, so the first measured run may include cold-cache effects.")
    if orig.cv_pct > HIGH_VARIABILITY_CV or opt.cv_pct > HIGH_VARIABILITY_CV:
        caveats.append(
            f"The timings were noisy (spread {max(orig.cv_pct, opt.cv_pct):g}% of the mean). Other activity on the machine "
            "can cause this; run the benchmark again or with more runs before relying on small differences."
        )
    if max(orig.mean_ms, opt.mean_ms) < 5:
        caveats.append("Both queries run in a few milliseconds, where timer resolution and system noise are a large share of the time.")
    if not rows_match:
        caveats.append("The two queries returned different numbers of rows, so this comparison is not like-for-like.")
    if v.verdict in ("no_clear_difference", "slower") and est_orig and est_opt and est_opt < est_orig * 0.9:
        caveats.append(
            f"The optimizer estimated fewer rows for the optimized query ({est_opt:,} vs {est_orig:,}), but the measurement "
            "did not show a gain. Estimates are guesses; the measurement is what counts."
        )
    if v.verdict == "faster" and est_orig and est_opt and est_opt >= est_orig:
        caveats.append("The optimizer's estimate did not predict this gain, so the speed-up may come from something other than fewer rows read.")
    caveats.append("Results describe this database, this data and this moment. They are measurements of single runs of the queries, not guarantees.")
    return text, caveats
