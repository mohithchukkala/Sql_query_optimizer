// Helpers for the Slow Queries page. Pure functions; every figure shown comes from the backend.
import { formatMs } from './benchmarkChart.js';

export const MAX_THRESHOLD_MS = 3_600_000;
export const SLOW_PAGE_SIZE = 15;

/** Reads the threshold box. Only a whole number of milliseconds from 1 to one hour is accepted; no request is sent otherwise. */
export function parseThreshold(raw) {
  const s = String(raw ?? '').trim();
  if (!/^\d+$/.test(s)) return { problem: 'Enter a whole number of milliseconds, for example 500.' };
  const value = Number(s);
  if (value < 1 || value > MAX_THRESHOLD_MS) return { problem: `The threshold must be between 1 and ${MAX_THRESHOLD_MS.toLocaleString()} ms.` };
  return { value };
}

export function slowParams(database, sort, order, page) {
  return { database, sort, order, limit: SLOW_PAGE_SIZE, offset: page * SLOW_PAGE_SIZE };
}

/** How far over the threshold. A stopped query is only known to be at least this far over. */
export function overThreshold(item) {
  const x = Number(item.times_threshold).toLocaleString(undefined, { maximumFractionDigits: 1 });
  return item.lower_bound ? `at least ${x}×` : `${x}×`;
}

/** What a re-measurement found, in words, compared with the saved threshold. */
export function remeasureMessage(result, thresholdMs) {
  const ms = Number(result.elapsed_ms);
  const time = `${formatMs(ms)} ms`;
  const note = result.truncated ? ` Only the first ${result.limits.max_rows.toLocaleString()} rows were fetched, as in the SQL editor.` : '';
  return ms > thresholdMs
    ? { tone: 'alert-warn', text: `Measured ${time} (run in editor). It is still above the ${thresholdMs.toLocaleString()} ms threshold.${note}` }
    : { tone: 'alert-ok', text: `Measured ${time} (run in editor). It is no longer above the ${thresholdMs.toLocaleString()} ms threshold, so it leaves the slow list.${note}` };
}
