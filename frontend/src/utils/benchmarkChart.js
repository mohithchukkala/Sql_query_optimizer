// Turns a benchmark result from the backend into chart rows and display text. Pure functions, no invented data.

// Chart colours: categorical slots 1 and 2 of the reference palette, validated for colour-blind separation and 3:1 contrast.
export const SERIES = {
  original: { label: 'Original query', short: 'original', color: '#2a78d6' },
  optimized: { label: 'Optimized query', short: 'optimized', color: '#eb6834' },
};

// An index simulation measures the SAME query twice: "original" is before the index exists, "optimized" after it.
export const SERIES_INDEX = {
  original: { label: 'Before index', short: 'before the index', color: SERIES.original.color },
  optimized: { label: 'After index', short: 'after the index', color: SERIES.optimized.color },
};

export const seriesOf = (result) => (result?.kind === 'INDEX' ? SERIES_INDEX : SERIES);

export const formatMs = (v) => {
  if (v == null) return '—';
  const n = Number(v);
  return n >= 100 ? n.toLocaleString(undefined, { maximumFractionDigits: 0 })
    : n >= 10 ? n.toLocaleString(undefined, { maximumFractionDigits: 1 })
      : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
};

export const formatCompact = (v) => {
  const n = Number(v);
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1)}M`;
  if (Math.abs(n) >= 1e3) return `${(n / 1e3).toFixed(n % 1e3 === 0 ? 0 : 1)}K`;
  return String(n);
};

/** Mean time per query: one row per query. */
export function meanTimeRows(result) {
  const series = seriesOf(result);
  return ['original', 'optimized'].map((key) => ({
    key,
    name: series[key].label,
    mean: result[key].stats.mean_ms,
    stdev: result[key].stats.stdev_ms,
    min: result[key].stats.min_ms,
    max: result[key].stats.max_ms,
    color: series[key].color,
  }));
}

/** Time of every measured run, numbered 1..N. Warm-up runs are not included: they are not part of the measurement. */
export function perRunRows(result) {
  const o = result.original.stats.runs_ms;
  const p = result.optimized.stats.runs_ms;
  return o.map((ms, i) => ({ run: i + 1, original: ms, optimized: p[i] ?? null }));
}

/** Rows: estimated (optimizer guess), actually read from tables (EXPLAIN ANALYZE), and returned to the client. */
export function rowsRows(result) {
  const measures = [
    ['Estimated rows examined', (s) => s.est_rows_examined],
    ['Actual rows read', (s) => s.actual_rows_read],
    ['Rows returned', (s) => s.rows_returned],
  ];
  return measures
    .map(([measure, get]) => ({
      measure,
      original: get(result.original) == null ? null : Math.round(get(result.original)),
      optimized: get(result.optimized) == null ? null : Math.round(get(result.optimized)),
    }))
    .filter((r) => r.original != null || r.optimized != null);
}

export const VERDICT = {
  faster: { label: 'Faster', tone: 'badge-ok' },
  slower: { label: 'Slower', tone: 'badge-error' },
  no_clear_difference: { label: 'No clear difference', tone: 'badge-warn' },
  insufficient_data: { label: 'Not enough data', tone: 'badge-warn' },
};

/** The headline figure. Only a clear difference gets a percentage as its headline; otherwise say so plainly. */
export function headline(result) {
  const pct = result.improvement_pct;
  switch (result.verdict) {
    case 'faster': return { big: `${pct}%`, small: `faster (${result.speedup}x)` };
    case 'slower': return { big: `${Math.abs(pct)}%`, small: 'slower' };
    case 'no_clear_difference': return { big: 'No clear difference', small: `measured change ${pct}%, within normal variation` };
    default: return { big: 'No result', small: 'too few runs completed' };
  }
}
