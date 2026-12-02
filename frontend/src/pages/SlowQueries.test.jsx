import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SlowQueries from './SlowQueries.jsx';
import * as api from '../services/api.js';
import { useConnection } from '../hooks/useConnection.js';

vi.mock('../services/api.js', () => ({
  getSlowQueries: vi.fn(), setSlowThreshold: vi.fn(), getHistoryFilters: vi.fn(), getLimits: vi.fn(),
  executeSql: vi.fn(), explainPlan: vi.fn(), getIndexRecommendations: vi.fn(), getRewriteSuggestions: vi.fn(),
}));
vi.mock('../hooks/useConnection.js', () => ({ useConnection: vi.fn() }));

const dropConnection = vi.fn();
const SQL = 'SELECT s.student_id\nFROM students s\nWHERE s.gpa > (SELECT AVG(gpa) FROM students WHERE department_id = s.department_id)';

const slowItem = (o = {}) => ({
  query_id: 7, database_name: 'querylens_demo', query_text: SQL, query_kind: 'SUBQUERY', actual_time_ms: 4000, actual_time_source: 'BENCHMARK',
  lower_bound: false, times_threshold: 8, executed_at: '2026-11-02 10:00:00', analyzed_at: '2026-11-02 10:00:00', est_rows: 20050,
  used_index: false, full_scan: true, needs_plan: false,
  causes: [
    { code: 'FULL_TABLE_SCAN', title: 'It reads a whole table', evidence: 'The saved plan has a full table scan and no index is used at all.', hint: 'An index may help.' },
    { code: 'CORRELATED_SUBQUERY', title: 'A subquery runs once for every outer row', evidence: 'Correlated subquery: SELECT AVG(gpa) ...', hint: 'Join a grouped derived table instead.' },
  ],
  optimizations: [{ optimization_id: 9, kind: 'REWRITE', title: 'Replace the correlated subquery', status: 'APPROVED', equivalence: 'VERIFIED', latest_verdict: 'slower' }],
  ...o,
});
const list = (items, o = {}) => ({ threshold_ms: 500, items, total: items.length, limit: 15, offset: 0, notes: ['Only queries QueryLens has run or measured can be detected.'], ...o });

function Where() { return <div data-testid="where">other page</div>; }
function mount() {
  return render(
    <MemoryRouter initialEntries={['/slow-queries']}>
      <Routes>
        <Route path="/slow-queries" element={<SlowQueries />} />
        <Route path="/editor" element={<Where />} />
        <Route path="/performance" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}
const text = (c) => c.textContent;
const lastParams = () => api.getSlowQueries.mock.calls.at(-1)[0];
const open = async (container) => {
  await waitFor(() => expect(container.querySelector('tbody .link-btn')).toBeTruthy());
  fireEvent.click(container.querySelector('tbody .link-btn'));
  await waitFor(() => expect(text(container)).toContain('Slow query #7'));
};

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  useConnection.mockReturnValue({ conn: { database: 'querylens_demo' }, dropConnection });
  api.getSlowQueries.mockResolvedValue(list([slowItem()]));
  api.getHistoryFilters.mockResolvedValue({ databases: ['querylens_demo', 'shop'], kinds: [], slow_threshold_ms: 500 });
  api.getLimits.mockResolvedValue({ max_rows: 1000, timeout_seconds: 10 });
  api.setSlowThreshold.mockImplementation(async (ms) => ({ threshold_ms: ms }));
});
afterEach(cleanup);

describe('SlowQueries list and threshold', () => {
  it('lists slow queries with their time, its source, how far over the threshold and the possible causes', async () => {
    const { container } = mount();
    await waitFor(() => expect(text(container)).toContain('1 slow query (over 500 ms)'));
    const row = container.querySelector('tbody tr').textContent;
    expect(row).toContain('4,000 ms');
    expect(row).toContain('benchmark average');
    expect(row).toContain('8×');
    expect(row).toContain('It reads a whole table');
    expect(row).toContain('A subquery runs once for every outer row');
    expect(container.querySelector('input[inputmode="numeric"]').value).toBe('500');
  });

  it('shows a query that was stopped by the time limit as "at least", never as a measured time', async () => {
    api.getSlowQueries.mockResolvedValue(list([slowItem({ actual_time_ms: 10000, actual_time_source: 'TIMEOUT', lower_bound: true, times_threshold: 20 })]));
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('tbody tr')).toBeTruthy());
    const row = container.querySelector('tbody tr').textContent;
    expect(row).toContain('at least 10,000 ms');
    expect(row).toContain('stopped at the time limit');
    expect(row).toContain('at least 20×');
  });

  it('saves a new threshold, confirms it, and reloads the list', async () => {
    const { container, getByText } = mount();
    await waitFor(() => expect(api.getSlowQueries).toHaveBeenCalledTimes(1));
    fireEvent.change(container.querySelector('input[inputmode="numeric"]'), { target: { value: '300' } });
    fireEvent.click(getByText('Save threshold'));
    await waitFor(() => expect(api.setSlowThreshold).toHaveBeenCalledWith(300));
    await waitFor(() => expect(text(container)).toContain('Slow-query threshold saved: 300 ms'));
    await waitFor(() => expect(api.getSlowQueries).toHaveBeenCalledTimes(2));
  });

  it.each(['', 'abc', '0', '1.5', '3600001'])('refuses the threshold %j without sending anything', async (value) => {
    const { container, getByText } = mount();
    await waitFor(() => expect(api.getSlowQueries).toHaveBeenCalledTimes(1));
    fireEvent.change(container.querySelector('input[inputmode="numeric"]'), { target: { value } });
    fireEvent.click(getByText('Save threshold'));
    expect(container.querySelector('[role="alert"]').textContent).toMatch(/whole number|between 1 and/);
    expect(api.setSlowThreshold).not.toHaveBeenCalled();
  });

  it('shows the server\'s message when the threshold cannot be saved', async () => {
    api.setSlowThreshold.mockRejectedValue(new Error('Request failed (500)'));
    const { container, getByText } = mount();
    await waitFor(() => expect(api.getSlowQueries).toHaveBeenCalledTimes(1));
    fireEvent.click(getByText('Save threshold'));
    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe('Request failed (500)'));
  });

  it('explains an empty list, naming the threshold, and says how to get queries into it', async () => {
    api.getSlowQueries.mockResolvedValue(list([], { threshold_ms: 800 }));
    const { container } = mount();
    await waitFor(() => expect(text(container)).toContain('No slow queries'));
    expect(text(container)).toContain('above 800 ms');
    expect(container.querySelector('a[href="/editor"]')).not.toBeNull();
    expect(container.querySelector('table')).toBeNull();
  });

  it('filters by database, sorts, and pages', async () => {
    api.getSlowQueries.mockResolvedValue(list([slowItem()], { total: 31 }));
    const { container, getByLabelText, getByText } = mount();
    await waitFor(() => expect(text(container)).toContain('Page 1 of 3'));
    fireEvent.change(getByLabelText('Database'), { target: { value: 'shop' } });
    await waitFor(() => expect(lastParams()).toMatchObject({ database: 'shop', offset: 0 }));
    const header = within(container.querySelector('thead'));
    fireEvent.click(header.getByText(/Execution time/));
    await waitFor(() => expect(lastParams()).toMatchObject({ sort: 'actual_time_ms', order: 'asc' }));
    expect(container.querySelector('th[aria-sort="ascending"]').textContent).toContain('Execution time');
    fireEvent.click(header.getByText('Measured'));
    await waitFor(() => expect(lastParams()).toMatchObject({ sort: 'executed_at', order: 'desc' }));
    fireEvent.click(getByText('Next'));
    await waitFor(() => expect(lastParams().offset).toBe(15));
  });

  it('shows a loading indicator and an error', async () => {
    let fail;
    api.getSlowQueries.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    const { container } = mount();
    expect(text(container)).toContain('Loading slow queries');
    fail(new Error('Request failed (500)'));
    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe('Request failed (500)'));
    expect(text(container)).not.toContain('Loading slow queries');
  });
});

describe('SlowQueries detail', () => {
  it('shows each possible cause with its evidence and the saved recommendations with the latest benchmark verdict', async () => {
    const { container } = mount();
    await open(container);
    const t = text(container);
    expect(t).toContain('The saved plan has a full table scan and no index is used at all.');
    expect(t).toContain('Join a grouped derived table instead.');
    expect(t).toContain('not a diagnosis');
    expect(t).toContain('Replace the correlated subquery');
    expect(t).toContain('Same results verified');
    expect(t).toContain('Benchmark: Slower');
    expect(t).toContain('benchmark average');
  });

  it('says plainly when there is no saved plan instead of guessing causes', async () => {
    api.getSlowQueries.mockResolvedValue(list([slowItem({ causes: [], needs_plan: true, optimizations: [] })]));
    const { container } = mount();
    await open(container);
    expect(text(container)).toContain('No execution plan was ever saved');
    expect(text(container)).toContain('No recommendations are saved');
  });

  it('opens the query in another page without running anything', async () => {
    const { container, getByText, getByTestId } = mount();
    await open(container);
    fireEvent.click(getByText('Open in SQL Editor'));
    expect(getByTestId('where')).not.toBeNull();
    expect(JSON.parse(sessionStorage.getItem('querylens_sql'))).toBe(SQL);
    expect(JSON.parse(sessionStorage.getItem('querylens_db'))).toBe('querylens_demo');
    expect(api.executeSql).not.toHaveBeenCalled();
  });

  it('opens the benchmark of a rewrite that was benchmarked', async () => {
    const { container, getByText, getByTestId } = mount();
    await open(container);
    fireEvent.click(getByText('Open its benchmark'));
    expect(getByTestId('where')).not.toBeNull();
    expect(JSON.parse(sessionStorage.getItem('querylens_bench_sel'))).toBe(9);
  });
});

describe('Analyze again', () => {
  const planResult = { summary: { full_table_scans: ['students'], indexes_used: [], uses_filesort: false }, estimated: { rows_examined: 4000000 } };
  const indexResult = { recommendations: [{ index_name: 'idx_students_department_id', table: 'students', columns: [{ name: 'department_id' }], benefit: { level: 'high' }, status: 'PROPOSED', explanation: 'The subquery filters on it.', create_sql: 'CREATE INDEX idx_students_department_id ON students (department_id)' }], notes: [] };
  const rewriteResult = { suggestions: [{ id: 12, kind: 'rewrite', rule_code: 'R', title: 'Replace the correlated subquery with a join to grouped results', explanation: 'Computes it once per group.', plan_comparison: { verdict: 'lower_estimate', note: 'Fewer rows.' } }] };

  beforeEach(() => {
    api.explainPlan.mockResolvedValue(planResult);
    api.getIndexRecommendations.mockResolvedValue(indexResult);
    api.getRewriteSuggestions.mockResolvedValue(rewriteResult);
  });

  it('reads the plan and the recommendations for the saved query and shows them, without running the query', async () => {
    const { container, getByText } = mount();
    await open(container);
    fireEvent.click(getByText('Analyze again'));
    await waitFor(() => expect(text(container)).toContain('Fresh analysis of this query'));
    expect(api.explainPlan).toHaveBeenCalledWith(SQL, 'querylens_demo');
    expect(api.getIndexRecommendations).toHaveBeenCalledWith(SQL, 'querylens_demo');
    expect(api.getRewriteSuggestions).toHaveBeenCalledWith(SQL, 'querylens_demo');
    expect(api.executeSql).not.toHaveBeenCalled();
    const t = text(container);
    expect(t).toContain('Full table scan on students');
    expect(t).toContain(`${(4000000).toLocaleString()} rows examined (estimate)`);  // grouped the way the viewer's locale groups digits
    expect(t).toContain('idx_students_department_id');
    expect(t).toContain('Replace the correlated subquery with a join to grouped results');
    expect(t).toContain('Nothing was applied');
    await waitFor(() => expect(api.getSlowQueries.mock.calls.length).toBeGreaterThan(1)); // the list is reloaded: the saved data changed
  });

  it('shows what worked when one part fails', async () => {
    api.getIndexRecommendations.mockRejectedValue(new Error('Request failed (500)'));
    const { container, getByText } = mount();
    await open(container);
    fireEvent.click(getByText('Analyze again'));
    await waitFor(() => expect(text(container)).toContain('Index recommendations: Request failed (500)'));
    expect(text(container)).toContain('Full table scan on students');
    expect(text(container)).toContain('Replace the correlated subquery with a join');
  });

  it('drops the connection when the session has expired', async () => {
    const expired = Object.assign(new Error('No active connection.'), { status: 401 });
    api.explainPlan.mockRejectedValue(expired);
    const { container, getByText } = mount();
    await open(container);
    fireEvent.click(getByText('Analyze again'));
    await waitFor(() => expect(dropConnection).toHaveBeenCalled());
  });

  it('is disabled without a connection, and says why, while the saved information still shows', async () => {
    useConnection.mockReturnValue({ conn: null, dropConnection });
    const { container, getByText } = mount();
    await open(container);
    expect(getByText('Analyze again').disabled).toBe(true);
    expect(getByText('Re-measure').disabled).toBe(true);
    expect(text(container)).toContain('need a database connection');
    expect(text(container)).toContain('The saved plan has a full table scan');
  });
});

describe('Re-measure', () => {
  it('asks for confirmation first and runs nothing until it is given', async () => {
    const { container, getByText } = mount();
    await open(container);
    fireEvent.click(getByText('Re-measure'));
    const dialog = container.ownerDocument.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain('once');
    expect(dialog.textContent).toContain('stopped after 10 s');
    expect(dialog.textContent).toContain('1,000 rows');
    expect(dialog.textContent).toContain('read-only');
    expect(api.executeSql).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByText('Cancel'));
    expect(container.ownerDocument.querySelector('[role="dialog"]')).toBeNull();
    expect(api.executeSql).not.toHaveBeenCalled();
  });

  it('runs the query once after confirming and reports whether it is still slow', async () => {
    api.executeSql.mockResolvedValue({ elapsed_ms: 820.4, truncated: true, limits: { max_rows: 1000, timeout_seconds: 10 } });
    const { container, getByText } = mount();
    await open(container);
    fireEvent.click(getByText('Re-measure'));
    fireEvent.click(within(container.ownerDocument.querySelector('[role="dialog"]')).getByText('Run and measure'));
    await waitFor(() => expect(text(container)).toContain('Measured 820 ms'));
    expect(api.executeSql).toHaveBeenCalledTimes(1);
    expect(api.executeSql).toHaveBeenCalledWith(SQL, 'querylens_demo');
    expect(text(container)).toContain('still above the 500 ms threshold');
    expect(text(container)).toContain('first 1,000 rows');
    await waitFor(() => expect(api.getSlowQueries.mock.calls.length).toBeGreaterThan(1));
  });

  it('says it left the list when the new time is under the threshold, even though its row disappears', async () => {
    api.executeSql.mockResolvedValue({ elapsed_ms: 12.5, truncated: false, limits: { max_rows: 1000, timeout_seconds: 10 } });
    const { container, getByText } = mount();
    await open(container);
    api.getSlowQueries.mockResolvedValue(list([]));
    fireEvent.click(getByText('Re-measure'));
    fireEvent.click(within(container.ownerDocument.querySelector('[role="dialog"]')).getByText('Run and measure'));
    await waitFor(() => expect(text(container)).toContain('no longer above the 500 ms threshold'));
    await waitFor(() => expect(text(container)).toContain('No slow queries'));
    expect(text(container)).toContain('no longer above');
  });

  it('shows the limit error when the query is stopped again, and reloads the list', async () => {
    api.executeSql.mockRejectedValue(new Error('Query stopped: it ran longer than the 10s limit.'));
    const { container, getByText } = mount();
    await open(container);
    fireEvent.click(getByText('Re-measure'));
    fireEvent.click(within(container.ownerDocument.querySelector('[role="dialog"]')).getByText('Run and measure'));
    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain('ran longer than the 10s limit'));
    expect(container.ownerDocument.querySelector('[role="dialog"]')).toBeNull();
    await waitFor(() => expect(api.getSlowQueries.mock.calls.length).toBeGreaterThan(1));
  });
});
