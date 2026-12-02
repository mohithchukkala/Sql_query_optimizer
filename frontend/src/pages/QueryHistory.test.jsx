import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import QueryHistory from './QueryHistory.jsx';
import * as api from '../services/api.js';

vi.mock('../services/api.js', () => ({
  getHistory: vi.fn(), getHistoryFilters: vi.fn(), getHistoryDetail: vi.fn(),
}));

const item = (o = {}) => ({
  query_id: 1, database_name: 'shop', query_text: 'SELECT *\nFROM orders\nWHERE customer_id = 5', query_kind: 'SIMPLE',
  analyzed_at: '2026-11-02 10:00:00', est_cost: 2037.4, est_rows: 5000, actual_time_ms: 30.8, actual_time_source: 'BENCHMARK',
  executed_at: '2026-11-02 10:00:00', actual_rows: 12, used_index: false, full_scan: true, optimization_count: 2, benchmark_count: 1, ...o,
});
const list = (items, total = items.length) => ({ items, total, limit: 15, offset: 0 });
const detail = (o = {}) => ({
  item: item(), parsed: null, tables: ['orders'],
  optimizations: [{
    optimization_id: 9, kind: 'REWRITE', rule_code: 'REWRITE_CORRELATED_SUBQUERY', title: 'Replace the correlated subquery',
    explanation: 'It re-runs for every row.', status: 'APPROVED', equivalence: 'VERIFIED', suggested_sql: 'SELECT 2', created_at: '2026-11-02',
    benchmarks: [{ id: 3, measured_at: '2026-11-02 10:05:00', runs: 5, original_mean_ms: 30.8, optimized_mean_ms: 156, improvement_pct: -406.5, verdict: 'slower' }],
  }],
  ...o,
});

function Where() { return <div data-testid="where">other page</div>; }
function mount(path = '/history') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/history" element={<QueryHistory />} />
        <Route path="/editor" element={<Where />} />
        <Route path="/performance" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}
const text = (c) => c.textContent;
const lastParams = () => api.getHistory.mock.calls.at(-1)[0];

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  api.getHistoryFilters.mockResolvedValue({ databases: ['shop', 'hr'], kinds: ['SIMPLE', 'JOIN', 'SUBQUERY', 'AGGREGATE', 'SET_OPERATION'], slow_threshold_ms: 500 });
  api.getHistory.mockResolvedValue(list([item(), item({ query_id: 2, query_text: 'SELECT 1', actual_time_ms: null, actual_time_source: null, query_kind: 'JOIN', used_index: null, full_scan: null })]));
});
afterEach(cleanup);

describe('QueryHistory', () => {
  it('lists saved queries with their time and where the time came from; never-run queries say so', async () => {
    const { container } = mount();
    await waitFor(() => expect(text(container)).toContain('2 saved queries'));
    const rows = container.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('30.8 ms');
    expect(rows[0].textContent).toContain('benchmark average');
    expect(rows[0].textContent).toContain('Full table scan');
    expect(rows[1].textContent).toContain('not measured');
    expect(rows[1].textContent).toContain('Not known');
    expect(api.getHistory).toHaveBeenCalledTimes(1);
    expect(lastParams()).toMatchObject({ sort: 'analyzed_at', order: 'desc', limit: 15, offset: 0 });
  });

  it('shows a query that was stopped by the time limit as "at least", in the list and in its details', async () => {
    const stopped = item({ query_id: 5, actual_time_ms: 10000, actual_time_source: 'TIMEOUT' });
    api.getHistory.mockResolvedValue(list([stopped]));
    api.getHistoryDetail.mockResolvedValue(detail({ item: stopped, optimizations: [] }));
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('tbody tr')).toBeTruthy());
    expect(container.querySelector('tbody tr').textContent).toContain('at least 10,000 ms');
    expect(container.querySelector('tbody tr').textContent).toContain('stopped at the time limit');
    fireEvent.click(container.querySelector('tbody .link-btn'));
    await waitFor(() => expect(text(container)).toContain('Saved query #5'));
    expect(text(container)).toContain('at least 10,000 ms');
    expect(text(container)).toContain('took at least this long');
  });

  it('shows a loading indicator and then clears it', async () => {
    let release;
    api.getHistory.mockReturnValue(new Promise((r) => { release = r; }));
    const { container } = mount();
    expect(text(container)).toContain('Loading history');
    release(list([item()]));
    await waitFor(() => expect(text(container)).not.toContain('Loading history'));
  });

  it('searches by the typed text when the form is submitted', async () => {
    const { container, getByText } = mount();
    await waitFor(() => expect(api.getHistory).toHaveBeenCalledTimes(1));
    fireEvent.change(container.querySelector('input[type="search"]'), { target: { value: 'customer_id' } });
    fireEvent.click(getByText('Search', { selector: 'button' }));
    await waitFor(() => expect(api.getHistory).toHaveBeenCalledTimes(2));
    expect(lastParams().search).toBe('customer_id');
    expect(container.querySelector('input[type="search"]').value).toBe('customer_id');
  });

  it('filters by query type, database and timing as soon as they are chosen', async () => {
    const { getByLabelText } = mount();
    await waitFor(() => expect(api.getHistory).toHaveBeenCalledTimes(1));
    fireEvent.change(getByLabelText('Query type'), { target: { value: 'JOIN' } });
    await waitFor(() => expect(lastParams().kind).toBe('JOIN'));
    fireEvent.change(getByLabelText('Database'), { target: { value: 'hr' } });
    await waitFor(() => expect(lastParams()).toMatchObject({ kind: 'JOIN', database: 'hr' }));
    fireEvent.change(getByLabelText('Timing'), { target: { value: 'yes' } });
    await waitFor(() => expect(lastParams()).toMatchObject({ kind: 'JOIN', database: 'hr', measured: 'yes' }));
  });

  it('filters by an execution-time range', async () => {
    const { getByLabelText, getByText } = mount();
    await waitFor(() => expect(api.getHistory).toHaveBeenCalledTimes(1));
    fireEvent.change(getByLabelText('Min time (ms)'), { target: { value: '10' } });
    fireEvent.change(getByLabelText('Max time (ms)'), { target: { value: '200' } });
    fireEvent.click(getByText('Search', { selector: 'button' }));
    await waitFor(() => expect(lastParams()).toMatchObject({ min_ms: '10', max_ms: '200' }));
  });

  it('refuses a minimum above the maximum and sends no request for it', async () => {
    const { container, getByLabelText, getByText } = mount();
    await waitFor(() => expect(api.getHistory).toHaveBeenCalledTimes(1));
    fireEvent.change(getByLabelText('Min time (ms)'), { target: { value: '500' } });
    fireEvent.change(getByLabelText('Max time (ms)'), { target: { value: '5' } });
    fireEvent.click(getByText('Search', { selector: 'button' }));
    expect(container.querySelector('[role="alert"]').textContent).toMatch(/larger than the maximum/);
    expect(api.getHistory).toHaveBeenCalledTimes(1);
  });

  it('sorts when a column header is clicked, toggles the direction, and marks the sorted column', async () => {
    const { container } = mount();
    await waitFor(() => expect(api.getHistory).toHaveBeenCalledTimes(1));
    const header = within(container.querySelector('thead'));
    fireEvent.click(header.getByText('Execution time'));
    await waitFor(() => expect(lastParams()).toMatchObject({ sort: 'actual_time_ms', order: 'desc' }));
    fireEvent.click(header.getByText(/Execution time/));
    await waitFor(() => expect(lastParams()).toMatchObject({ sort: 'actual_time_ms', order: 'asc' }));
    expect(container.querySelector('th[aria-sort="ascending"]').textContent).toContain('Execution time');
    fireEvent.click(header.getByText('Database'));
    await waitFor(() => expect(lastParams()).toMatchObject({ sort: 'database_name', order: 'asc' }));
  });

  it('pages through the results', async () => {
    api.getHistory.mockResolvedValue(list([item()], 31));
    const { container, getByText } = mount();
    await waitFor(() => expect(text(container)).toContain('Page 1 of 3'));
    expect(getByText('Previous').disabled).toBe(true);
    fireEvent.click(getByText('Next'));
    await waitFor(() => expect(lastParams().offset).toBe(15));
    await waitFor(() => expect(text(container)).toContain('Page 2 of 3'));
  });

  it('explains an empty history and links to where queries come from', async () => {
    api.getHistory.mockResolvedValue(list([]));
    const { container } = mount();
    await waitFor(() => expect(text(container)).toContain('No saved queries yet'));
    expect(container.querySelector('a[href="/editor"]')).not.toBeNull();
    expect(container.querySelector('table')).toBeNull();
  });

  it('says when filters match nothing and clears them with one click', async () => {
    api.getHistory.mockResolvedValueOnce(list([item()])).mockResolvedValue(list([]));
    const { container, getByLabelText, getByText } = mount();
    await waitFor(() => expect(text(container)).toContain('1 saved query'));
    fireEvent.change(getByLabelText('Query type'), { target: { value: 'JOIN' } });
    await waitFor(() => expect(text(container)).toContain('No saved queries match'));
    api.getHistory.mockResolvedValue(list([item()]));
    fireEvent.click(container.querySelector('.empty-state button'));
    await waitFor(() => expect(lastParams().kind).toBe(''));
    await waitFor(() => expect(text(container)).toContain('1 saved query'));
    expect(getByLabelText('Query type').value).toBe('');
  });

  it('shows an error when the history cannot be loaded', async () => {
    api.getHistory.mockRejectedValue(new Error('Request failed (500)'));
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe('Request failed (500)'));
  });

  it('opens the saved analysis of a query, showing a slower benchmark as slower', async () => {
    api.getHistoryDetail.mockResolvedValue(detail());
    const { container } = mount();
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(2));
    fireEvent.click(container.querySelector('tbody .link-btn'));
    await waitFor(() => expect(text(container)).toContain('Saved query #1'));
    expect(api.getHistoryDetail).toHaveBeenCalledWith(1);
    const t = text(container);
    expect(t).toContain('Replace the correlated subquery');
    expect(t).toContain('Same results verified');
    expect(t).toContain('30.8 ms');
    expect(t).toContain('156 ms');
    expect(t).toContain('406.5% slower');
    expect(t).toContain('Slower');
    expect(t).not.toMatch(/406\.5% faster/);
    expect(t).toContain('benchmark average');
  });

  it('opens straight to a query when the address names it', async () => {
    api.getHistoryDetail.mockResolvedValue(detail());
    const { container } = mount('/history?query=1');
    await waitFor(() => expect(text(container)).toContain('Saved query #1'));
    expect(api.getHistoryDetail).toHaveBeenCalledWith(1);
  });

  it('says so when a saved query cannot be found', async () => {
    api.getHistoryDetail.mockRejectedValue(new Error('There is no saved query with id 99.'));
    const { container } = mount('/history?query=99');
    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain('no saved query with id 99'));
  });

  it('reopens a saved query in the SQL editor with its SQL and database, running nothing', async () => {
    api.getHistoryDetail.mockResolvedValue(detail());
    const { container, getByText, getByTestId } = mount();
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(2));
    fireEvent.click(container.querySelector('tbody .link-btn'));
    await waitFor(() => expect(text(container)).toContain('Saved query #1'));
    fireEvent.click(getByText('Open in SQL Editor'));
    expect(getByTestId('where')).not.toBeNull();
    expect(JSON.parse(sessionStorage.getItem('querylens_sql'))).toBe('SELECT *\nFROM orders\nWHERE customer_id = 5');
    expect(JSON.parse(sessionStorage.getItem('querylens_db'))).toBe('shop');
  });

  it('opens a rewrite\'s benchmark in Performance Comparison', async () => {
    api.getHistoryDetail.mockResolvedValue(detail());
    const { container, getByText, getByTestId } = mount();
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(2));
    fireEvent.click(container.querySelector('tbody .link-btn'));
    await waitFor(() => expect(text(container)).toContain('Saved query #1'));
    fireEvent.click(getByText('Open this benchmark'));
    expect(getByTestId('where')).not.toBeNull();
    expect(JSON.parse(sessionStorage.getItem('querylens_bench_sel'))).toBe(9);
  });

  it('says a rewrite was not benchmarked when it has no results', async () => {
    api.getHistoryDetail.mockResolvedValue(detail({ optimizations: [{ ...detail().optimizations[0], benchmarks: [] }] }));
    const { container } = mount('/history?query=1');
    await waitFor(() => expect(text(container)).toContain('Not benchmarked yet'));
    expect(text(container)).not.toContain('Open this benchmark');
  });
});
