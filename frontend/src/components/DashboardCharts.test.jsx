import { describe, expect, it } from 'vitest';
import { comparisonRows, indexUsageRows } from './DashboardCharts.jsx';

describe('comparisonRows', () => {
  it('keeps the measured numbers and states a slower result as slower', () => {
    const rows = comparisonRows([
      { optimization_id: 9, label: 'Rewrite A', original_mean_ms: 30.8, optimized_mean_ms: 156, improvement_pct: -406.5, verdict: 'slower' },
      { optimization_id: 4, label: 'Rewrite B', original_mean_ms: 200, optimized_mean_ms: 20, improvement_pct: 90, verdict: 'faster' },
    ]);
    expect(rows[0]).toMatchObject({ id: 9, name: '#9', original: 30.8, optimized: 156, verdict: 'slower', result: '406.5% slower' });
    expect(rows[1]).toMatchObject({ original: 200, optimized: 20, verdict: 'faster', result: '90% faster' });
  });

  it('is empty when nothing was benchmarked', () => {
    expect(comparisonRows([])).toEqual([]);
  });
});

describe('indexUsageRows', () => {
  it('has one bar per bucket and keeps unknown separate', () => {
    const rows = indexUsageRows({ full_table_scan: 5, uses_index: 6, neither: 1, unknown: 2 });
    expect(rows.map((r) => [r.name, r.count])).toEqual([
      ['Full table scan', 5], ['Uses an index', 6], ['No index needed', 1], ['Not known', 2],
    ]);
  });
});
