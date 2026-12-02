// Display helpers for the query history, dashboard and slow queries. Pure functions; every value shown comes from the backend.
import { formatMs } from './benchmarkChart.js';

export const PAGE_SIZE = 15;

export const KIND_LABEL = {
  SIMPLE: 'Simple', JOIN: 'Join', SUBQUERY: 'Subquery', AGGREGATE: 'Aggregate', SET_OPERATION: 'Set operation',
};

// Where a saved execution time came from. They are different measurements, so the source is always shown with the time.
export const SOURCE_LABEL = { RUN: 'run in editor', EXPLAIN_ANALYZE: 'EXPLAIN ANALYZE', BENCHMARK: 'benchmark average', TIMEOUT: 'stopped at the time limit' };
export const SOURCE_HELP = {
  RUN: 'Wall-clock time of one run in the SQL editor, including fetching up to the row limit.',
  EXPLAIN_ANALYZE: 'Time measured by MySQL itself during EXPLAIN ANALYZE, without sending rows to the client.',
  BENCHMARK: 'Average wall-clock time of several measured runs in Performance Comparison.',
  TIMEOUT: 'The query was stopped by the time limit, so it took at least this long. The real time is longer and unknown.',
};

/** A saved time as text. A query stopped by the time limit is shown as a lower bound, never as if it were a measurement. */
export function timeText(ms, source) {
  if (ms == null) return null;
  return source === 'TIMEOUT' ? `at least ${Number(ms).toLocaleString()} ms` : `${formatMs(ms)} ms`;
}

export const shorten = (sql, n = 90) => {
  const flat = String(sql).replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
};

/** What the saved plan says about indexes. Unknown stays unknown instead of being guessed. */
export function indexLabel(item) {
  if (item.full_scan === true) return { text: 'Full table scan', tone: 'badge-warn' };
  if (item.used_index === true) return { text: 'Uses an index', tone: 'badge-ok' };
  if (item.full_scan === false && item.used_index === false) return { text: 'No index needed', tone: '' };
  return { text: 'Not known', tone: '' };
}

/** Request parameters for GET /api/history from the filter form. Empty fields are left out. */
export function historyParams(filters, sort, order, page) {
  return {
    search: filters.search.trim(),
    kind: filters.kind,
    database: filters.database,
    min_ms: filters.minMs,
    max_ms: filters.maxMs,
    measured: filters.measured,
    sort,
    order,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
  };
}

export const EMPTY_FILTERS = { search: '', kind: '', database: '', minMs: '', maxMs: '', measured: '' };

export const hasFilters = (f) => Object.values(f).some((v) => String(v).trim() !== '');

/** Returns a message when the time range makes no sense, so no request is sent for it. */
export function filterProblem(f) {
  for (const [label, v] of [['minimum', f.minMs], ['maximum', f.maxMs]]) {
    if (v !== '' && (!Number.isFinite(Number(v)) || Number(v) < 0)) return `The ${label} time must be a number of milliseconds, 0 or more.`;
  }
  if (f.minMs !== '' && f.maxMs !== '' && Number(f.minMs) > Number(f.maxMs)) return 'The minimum time is larger than the maximum time.';
  return '';
}

/**
 * Reopen a saved query in another page. Those pages restore their input from sessionStorage, so this writes the SQL
 * (and database, or a benchmark selection) there before navigating. Nothing is run by reopening.
 */
export function stashForReopen({ sql, database, optimizationId, simulationId }) {
  try {
    if (sql != null) sessionStorage.setItem('querylens_sql', JSON.stringify(sql));
    if (database) sessionStorage.setItem('querylens_db', JSON.stringify(database));
    if (optimizationId != null) sessionStorage.setItem('querylens_bench_sel', JSON.stringify(optimizationId));
    if (simulationId != null) sessionStorage.setItem('querylens_sim_sel', JSON.stringify(simulationId));
  } catch { /* storage unavailable: the page will just open empty */ }
}

/** A benchmark result in words. The verdict decides the wording, so a slower result can never read as an improvement. */
export function describeBenchmark(b) {
  const pct = b.improvement_pct;
  if (b.verdict === 'faster' && pct != null) return `${pct}% faster`;
  if (b.verdict === 'slower' && pct != null) return `${Math.abs(pct)}% slower`;
  if (b.verdict === 'no_clear_difference') return 'no clear difference';
  return 'not enough data';
}
