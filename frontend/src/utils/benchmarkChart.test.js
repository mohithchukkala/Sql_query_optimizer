import { describe, expect, it } from 'vitest';
import { SERIES, formatCompact, formatMs, headline, meanTimeRows, perRunRows, rowsRows } from './benchmarkChart.js';

const side = (o = {}) => ({
  stats: { runs_ms: [10, 12, 11], warmup_ms: [40], mean_ms: 11, median_ms: 11, min_ms: 10, max_ms: 12, stdev_ms: 1, cv_pct: 9.1 },
  rows_returned: 100, est_rows_examined: 5000, actual_rows_read: 4800.4, ...o,
});
const result = (o = {}) => ({
  original: side(),
  optimized: side({ stats: { runs_ms: [2, 3, 2], warmup_ms: [9], mean_ms: 2.3, median_ms: 2, min_ms: 2, max_ms: 3, stdev_ms: 0.6, cv_pct: 25 }, est_rows_examined: 120, actual_rows_read: 100 }),
  verdict: 'faster', improvement_pct: 79.1, speedup: 4.78, ...o,
});

describe('chart rows', () => {
  it('mean chart has one row per query, with the series colours', () => {
    const rows = meanTimeRows(result());
    expect(rows.map((r) => r.name)).toEqual(['Original query', 'Optimized query']);
    expect(rows.map((r) => r.mean)).toEqual([11, 2.3]);
    expect(rows[0].color).toBe(SERIES.original.color);
    expect(rows[1].color).toBe(SERIES.optimized.color);
  });

  it('per-run chart numbers the measured runs and leaves warm-up out', () => {
    const rows = perRunRows(result());
    expect(rows).toEqual([
      { run: 1, original: 10, optimized: 2 }, { run: 2, original: 12, optimized: 3 }, { run: 3, original: 11, optimized: 2 },
    ]);
    expect(JSON.stringify(rows)).not.toContain('40'); // the 40 ms warm-up run is not plotted
  });

  it('rows chart keeps estimated, actual and returned rows as separate measures', () => {
    const rows = rowsRows(result());
    expect(rows.map((r) => r.measure)).toEqual(['Estimated rows examined', 'Actual rows read', 'Rows returned']);
    expect(rows[1]).toEqual({ measure: 'Actual rows read', original: 4800, optimized: 100 });
  });

  it('rows chart drops measures that are unavailable instead of plotting zero', () => {
    const r = result({ original: side({ actual_rows_read: null }), optimized: side({ actual_rows_read: null }) });
    expect(rowsRows(r).map((x) => x.measure)).toEqual(['Estimated rows examined', 'Rows returned']);
  });
});

describe('headline', () => {
  it('shows a percentage only for a clear difference', () => {
    expect(headline(result())).toEqual({ big: '79.1%', small: 'faster (4.78x)' });
    expect(headline(result({ verdict: 'slower', improvement_pct: -40.2 }))).toEqual({ big: '40.2%', small: 'slower' });
  });

  it('says "no clear difference" instead of presenting noise as a gain', () => {
    const h = headline(result({ verdict: 'no_clear_difference', improvement_pct: 3.2 }));
    expect(h.big).toBe('No clear difference');
    expect(h.small).toContain('3.2%');
    expect(h.small).toContain('normal variation');
  });

  it('handles an unfinished benchmark', () => {
    expect(headline(result({ verdict: 'insufficient_data' })).big).toBe('No result');
  });
});

describe('number formatting', () => {
  it('formats milliseconds with sensible precision', () => {
    expect(formatMs(1234.56)).toBe((1235).toLocaleString());
    expect(formatMs(12.34)).toBe('12.3');
    expect(formatMs(1.234)).toBe('1.23');
    expect(formatMs(null)).toBe('—');
  });

  it('compacts large row counts', () => {
    expect(formatCompact(500)).toBe('500');
    expect(formatCompact(2000)).toBe('2K');
    expect(formatCompact(199174)).toBe('199.2K');
    expect(formatCompact(3000000)).toBe('3M');
  });
});
