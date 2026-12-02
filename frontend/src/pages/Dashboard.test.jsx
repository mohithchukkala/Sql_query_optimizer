import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Dashboard from './Dashboard.jsx';
import * as api from '../services/api.js';

vi.mock('../services/api.js', () => ({ getDashboard: vi.fn(), getHistoryFilters: vi.fn() }));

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

beforeAll(() => { globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; });

const totals = (o = {}) => ({
  queries_analyzed: 14, queries_with_time: 9, average_ms: 120.5, max_ms: 910, slow_threshold_ms: 500, slow_queries: 2,
  recommendations: 7, recommendations_by_kind: { INDEX: 4, REWRITE: 3 },
  recommendations_by_status: { PROPOSED: 3, APPROVED: 2, REJECTED: 2, APPLIED: 0 },
  optimizations_benchmarked: 2, verdicts: { faster: 0, slower: 2, no_clear_difference: 0, insufficient_data: 0 },
  successful_optimizations: 0, ...o,
});
const dash = (o = {}) => ({
  database: null, totals: totals(),
  recent: [{ query_id: 4, database_name: 'shop', query_text: 'SELECT *\nFROM orders', analyzed_at: '2026-11-02 10:00:00', actual_time_ms: 30.8,
    actual_time_source: 'BENCHMARK', used_index: false, full_scan: true }],
  comparisons: [{ optimization_id: 9, label: 'Replace the correlated subquery', database_name: 'shop', measured_at: '2026-11-02 10:05:00', runs: 5,
    original_mean_ms: 30.8, optimized_mean_ms: 156, improvement_pct: -406.5, verdict: 'slower' }],
  index_usage: { full_table_scan: 5, uses_index: 6, neither: 1, unknown: 2, index_recommendations_by_status: { PROPOSED: 2, APPROVED: 1, REJECTED: 1, APPLIED: 0 } },
  notes: ['Averages include only queries that have a measured time.'],
  ...o,
});

const mount = () => render(<MemoryRouter><Dashboard /></MemoryRouter>);
const tile = (container, label) => [...container.querySelectorAll('.metric-card')].find((c) => c.textContent.includes(label));

beforeEach(() => {
  vi.clearAllMocks();
  api.getHistoryFilters.mockResolvedValue({ databases: ['shop', 'hr'], kinds: [], slow_threshold_ms: 500 });
  api.getDashboard.mockResolvedValue(dash());
});
afterEach(cleanup);

describe('Dashboard', () => {
  it('shows every headline figure exactly as the backend computed it', async () => {
    const { container } = mount();
    await waitFor(() => expect(tile(container, 'Queries analyzed')).toBeTruthy());
    expect(tile(container, 'Queries analyzed').textContent).toContain('14');
    expect(tile(container, 'Queries analyzed').textContent).toContain('9 have a measured time');
    expect(tile(container, 'Average execution time').textContent).toContain('121 ms');  // 120.5, rounded like every other time (100 ms and up)
    expect(tile(container, 'Slow queries').textContent).toContain('2');
    expect(tile(container, 'Slow queries').textContent).toContain('500 ms');
    expect(tile(container, 'Optimization recommendations').textContent).toContain('4 index, 3 rewrite');
    expect(tile(container, 'Optimization recommendations').textContent).toContain('7');
  });

  it('says that queries stopped at the time limit are not in the average, and shows them as "at least" in recent analyses', async () => {
    api.getDashboard.mockResolvedValue(dash({
      totals: totals({ timed_out_queries: 2 }),
      recent: [{ query_id: 8, database_name: 'shop', query_text: 'SELECT 1', analyzed_at: '2026-11-02 10:00:00', actual_time_ms: 10000, actual_time_source: 'TIMEOUT', used_index: null, full_scan: null }],
    }));
    const { container } = mount();
    await waitFor(() => expect(tile(container, 'Average execution time')).toBeTruthy());
    expect(tile(container, 'Average execution time').textContent).toContain('2 queries stopped at the time limit are not included');
    const recent = [...container.querySelectorAll('tbody tr')].find((r) => r.textContent.includes('SELECT 1'));
    expect(recent.textContent).toContain('at least 10,000 ms');
    expect(tile(container, 'Slow queries').querySelector('a').getAttribute('href')).toBe('/slow-queries');
  });

  it('does not count slower benchmarks as successful optimizations', async () => {
    const { container } = mount();
    await waitFor(() => expect(tile(container, 'Successful optimizations')).toBeTruthy());
    const successful = tile(container, 'Successful optimizations');
    expect(successful.querySelector('.metric-value').textContent).toBe('0');
    expect(successful.textContent).toContain('out of 2 measured optimizations');
    const text = container.textContent;
    expect(text).toContain('Slower: 2');
    expect(text).toContain('Faster: 0');
    expect(text).toContain('never counted as a success');
  });

  it('counts a clearly faster rewrite as a success', async () => {
    api.getDashboard.mockResolvedValue(dash({ totals: totals({ successful_optimizations: 1, optimizations_benchmarked: 2, verdicts: { faster: 1, slower: 1, no_clear_difference: 0, insufficient_data: 0 } }) }));
    const { container } = mount();
    await waitFor(() => expect(tile(container, 'Successful optimizations')).toBeTruthy());
    expect(tile(container, 'Successful optimizations').querySelector('.metric-value').textContent).toBe('1');
    expect(container.textContent).toContain('Faster: 1');
  });

  it('draws the comparison and index-usage graphs from the stored numbers, with legend and table view', async () => {
    const { container } = mount();
    await waitFor(() => expect(container.querySelectorAll('figure.chart')).toHaveLength(2));
    const text = container.textContent;
    expect(text).toContain('Average time of each benchmarked rewrite');
    expect(text).toContain('Saved queries by index usage');
    expect(container.querySelectorAll('.chart-legend')).toHaveLength(1);  // two series need a legend; the single-series chart does not
    expect(container.querySelector('.chart-legend').textContent).toContain('Original query');
    expect(container.querySelector('.chart-legend').textContent).toContain('Optimized query');
    expect(container.querySelectorAll('details')).toHaveLength(2);
    expect(text).toContain('406.5% slower');  // the table view states the measured result in words
    expect(text).not.toMatch(/406\.5% faster/);
    const fills = [...container.querySelectorAll('.recharts-bar-rectangle path')].map((p) => p.getAttribute('fill'));
    expect(fills).toContain('#2a78d6');
    expect(fills).toContain('#eb6834');
  });

  it('lists recent analyses with the source of each time and links to the saved query', async () => {
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('tbody tr')).toBeTruthy());
    const row = [...container.querySelectorAll('tbody tr')].find((r) => r.textContent.includes('SELECT * FROM orders'));
    expect(row.textContent).toContain('30.8 ms');
    expect(row.textContent).toContain('benchmark average');
    expect(row.textContent).toContain('Full table scan');
    expect(row.querySelector('a').getAttribute('href')).toBe('/history?query=4');
  });

  it('reloads for one database when it is chosen', async () => {
    const { container, getByLabelText } = mount();
    await waitFor(() => expect(tile(container, 'Queries analyzed')).toBeTruthy());
    expect(api.getDashboard).toHaveBeenLastCalledWith('');
    await waitFor(() => expect([...getByLabelText('Database').options].map((o) => o.value)).toContain('hr'));
    fireEvent.change(getByLabelText('Database'), { target: { value: 'hr' } });
    await waitFor(() => expect(api.getDashboard).toHaveBeenLastCalledWith('hr'));
  });

  it('shows an empty state, not zeros dressed up as results, when nothing is saved', async () => {
    api.getDashboard.mockResolvedValue(dash({ totals: totals({ queries_analyzed: 0, queries_with_time: 0, average_ms: null, max_ms: null, slow_queries: 0, recommendations: 0,
      recommendations_by_kind: { INDEX: 0, REWRITE: 0 }, optimizations_benchmarked: 0, successful_optimizations: 0 }), recent: [], comparisons: [] }));
    const { container } = mount();
    await waitFor(() => expect(container.textContent).toContain('Nothing to show yet'));
    expect(container.querySelector('.metric-grid')).toBeNull();
    expect(container.querySelector('a[href="/editor"]')).not.toBeNull();
  });

  it('shows a dash for the average when no query has a measured time', async () => {
    api.getDashboard.mockResolvedValue(dash({ totals: totals({ queries_with_time: 0, average_ms: null, max_ms: null, slow_queries: 0 }) }));
    const { container } = mount();
    await waitFor(() => expect(tile(container, 'Average execution time')).toBeTruthy());
    expect(tile(container, 'Average execution time').querySelector('.metric-value').textContent).toBe('—');
    expect(tile(container, 'Average execution time').textContent).toContain('No query has a measured time yet');
  });

  it('says that graphs wait for a benchmark when there is none', async () => {
    api.getDashboard.mockResolvedValue(dash({ comparisons: [], totals: totals({ optimizations_benchmarked: 0, verdicts: { faster: 0, slower: 0, no_clear_difference: 0, insufficient_data: 0 } }) }));
    const { container } = mount();
    await waitFor(() => expect(container.textContent).toContain('Graphs appear after a rewrite is benchmarked'));
    expect(container.textContent).toContain('Nothing has been measured yet');
    expect(container.querySelectorAll('figure.chart')).toHaveLength(1);
  });

  it('shows an error and a loading indicator', async () => {
    let fail;
    api.getDashboard.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    const { container } = mount();
    expect(container.textContent).toContain('Loading dashboard');
    fail(new Error('Request failed (500)'));
    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe('Request failed (500)'));
    expect(container.textContent).not.toContain('Loading dashboard');
  });
});
