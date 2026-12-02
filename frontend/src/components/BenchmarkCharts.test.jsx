import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import BenchmarkCharts from './BenchmarkCharts.jsx';
import BenchmarkTable from './BenchmarkTable.jsx';

// jsdom has no layout, so give Recharts' responsive container a fixed size.
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal();
  const React = await import('react');
  return {
    ...actual,
    ResponsiveContainer: ({ children, height }) =>
      React.createElement('div', { style: { width: 600, height } }, React.cloneElement(children, { width: 600, height })),
  };
});

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
afterEach(cleanup);

const side = (label, o = {}) => ({
  label, sql: 'SELECT 1', rows_returned: 120, est_rows_examined: 5000, actual_rows_read: 4800,
  indexes_used: [], full_table_scans: ['employees'], full_index_scans: [], uses_filesort: false, uses_temporary_table: false,
  access: [{ table: 'employees', access_type: 'ALL', key: null }], explain_analyze_ms: 11,
  stats: { runs_ms: [10, 12, 11, 10.5, 11.5], warmup_ms: [40], mean_ms: 11, median_ms: 11, min_ms: 10, max_ms: 12, stdev_ms: 0.8, cv_pct: 7.3 },
  ...o,
});
const result = {
  id: 1, optimization_id: 5, database: 'querylens_demo', measured_at: '2026-11-02 10:00:00', runs: 5, warmup_runs: 1,
  original: side('original'),
  optimized: side('optimized', {
    stats: { runs_ms: [2, 3, 2, 2.5, 2.2], warmup_ms: [9], mean_ms: 2.34, median_ms: 2.2, min_ms: 2, max_ms: 3, stdev_ms: 0.4, cv_pct: 17 },
    est_rows_examined: 120, actual_rows_read: 100, indexes_used: ['employees.idx_x'], full_table_scans: [],
    access: [{ table: 'employees', access_type: 'ref', key: 'idx_x' }],
  }),
  verdict: 'faster', improvement_pct: 78.7, median_improvement_pct: 80, speedup: 4.7, delta_ms: 8.66, significant: true,
};

describe('BenchmarkCharts', () => {
  it('draws the three charts from the result, each with a legend naming both series', () => {
    const { container } = render(<BenchmarkCharts result={result} />);
    const figures = container.querySelectorAll('figure.chart');
    expect(figures).toHaveLength(3);
    const text = container.textContent;
    expect(text).toContain('Average time per run (ms)');
    expect(text).toContain('Time of each measured run (ms)');
    expect(text).toContain('Rows: estimated, actually read, and returned');
    expect(container.querySelectorAll('.chart-legend')).toHaveLength(3);
    for (const legend of container.querySelectorAll('.chart-legend')) {
      expect(legend.textContent).toContain('Original query');
      expect(legend.textContent).toContain('Optimized query');
    }
  });

  it('names the two sides of an index simulation Before index and After index in every legend, chart and table, with the same colours', () => {
    const idx = { ...result, kind: 'INDEX', index_name: 'idx_x' };
    const { container } = render(<><BenchmarkCharts result={idx} /><BenchmarkTable result={idx} /></>);
    for (const legend of container.querySelectorAll('.chart-legend')) {
      expect(legend.textContent).toContain('Before index');
      expect(legend.textContent).toContain('After index');
      expect(legend.textContent).not.toContain('Original query');
    }
    expect(container.textContent).not.toContain('Optimized query');
    expect(container.textContent).toContain('Before index (ms)');
    const fills = [...container.querySelectorAll('.recharts-bar-rectangle path')].map((p) => p.getAttribute('fill'));
    expect(fills).toContain('#2a78d6');
    expect(fills).toContain('#eb6834');
  });

  it('plots one bar per query and one line per query, in the series colours', () => {
    const { container } = render(<BenchmarkCharts result={result} />);
    const fills = [...container.querySelectorAll('.recharts-bar-rectangle path')].map((p) => p.getAttribute('fill'));
    expect(fills).toContain('#2a78d6');
    expect(fills).toContain('#eb6834');
    const strokes = [...container.querySelectorAll('.recharts-line-curve')].map((p) => p.getAttribute('stroke'));
    expect(strokes.sort()).toEqual(['#2a78d6', '#eb6834']);
    expect(container.querySelectorAll('.recharts-line-curve')[0].getAttribute('stroke-width')).toBe('2');
  });

  it('does not plot the warm-up run', () => {
    const { container } = render(<BenchmarkCharts result={result} />);
    // 5 measured runs per line: 5 dots each (the 40 ms warm-up would make it 6)
    expect(container.querySelectorAll('.recharts-line .recharts-line-dots circle')).toHaveLength(10);
  });

  it('explains that estimated rows are a guess and actual rows are measured', () => {
    const { container } = render(<BenchmarkCharts result={result} />);
    expect(container.textContent).toContain("optimizer's guess");
    expect(container.textContent).toContain('measured by EXPLAIN ANALYZE');
  });
});

describe('BenchmarkTable', () => {
  it('shows the statistics for both queries, including what was not counted', () => {
    const { container } = render(<BenchmarkTable result={result} />);
    const text = container.textContent;
    for (const s of ['Average time', 'Median time', 'Spread (std. dev.)', 'Warm-up run (not counted)', 'Rows returned',
      'Estimated rows examined', 'Actual rows read', 'Index used', 'Full table scans']) {
      expect(text).toContain(s);
    }
    expect(text).toContain('employees.idx_x');
    expect(text).toContain('employees: ALL');
    expect(text).toContain('employees: ref (idx_x)');
  });

  it('lists every measured run as a table', () => {
    const { container } = render(<BenchmarkTable result={result} />);
    const rows = container.querySelectorAll('details tbody tr');
    expect(rows).toHaveLength(5);
    expect(rows[0].textContent).toContain('10');
  });

  it('shows missing measurements as a dash instead of zero', () => {
    const r = { ...result, original: side('original', { actual_rows_read: null, est_rows_examined: null }) };
    const { container } = render(<BenchmarkTable result={r} />);
    const row = [...container.querySelectorAll('tr')].find((tr) => tr.textContent.startsWith('Actual rows read'));
    expect(row.textContent).toContain('—');
  });
});
