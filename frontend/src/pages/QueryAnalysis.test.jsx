import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import QueryAnalysis from './QueryAnalysis.jsx';
import * as api from '../services/api.js';
import { useConnection } from '../hooks/useConnection.js';

vi.mock('../services/api.js', () => ({ explainPlan: vi.fn(), explainAnalyze: vi.fn() }));
vi.mock('../hooks/useConnection.js', () => ({ useConnection: vi.fn() }));

const SQL = 'SELECT * FROM students WHERE gpa > 3';
const dropConnection = vi.fn();
const setDatabase = vi.fn();

const plan = (o = {}) => ({
  mode: 'estimate', database: 'querylens_demo',
  estimated: { query_cost: 2041.5, rows_examined: 20050 },
  actual: null,
  summary: { uses_index: false, indexes_used: [], full_table_scans: ['students'], full_index_scans: [], uses_filesort: true,
    uses_temporary_table: false, uses_join_buffer: false, join_count: 0 },
  notes: ['Estimates come from table statistics.'],
  explanation: [{ step: 1, text: 'MySQL reads every row of students.' }],
  findings: [{ code: 'FULL_TABLE_SCAN', severity: 'high', title: 'Full table scan on students', detail: 'No index is used.' }],
  tables: [{ position: 1, table: 'students', access_type: 'ALL', key: null, covering_index: false, possible_keys: [],
    est_rows_examined_per_scan: 20050, est_loops: 1, est_filtered_pct: 33.3, derived: false }],
  tree: [], tree_text: '-> Table scan on students', plan_json: { query_block: {} },
  ...o,
});
const analyzed = (o = {}) => plan({
  mode: 'analyze', actual: { time_ms: 4.25, rows_read_from_tables: 20050, rows_returned: 6100 }, ...o,
});

const mount = () => render(<MemoryRouter><QueryAnalysis /></MemoryRouter>);
const text = (c) => c.textContent;
const btn = (c, label) => [...c.querySelectorAll('button')].find((b) => b.textContent === label);
const area = (c) => c.querySelector('textarea');
const type = (c, v = SQL) => fireEvent.change(area(c), { target: { value: v } });

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  useConnection.mockReturnValue({ conn: { database: 'querylens_demo' }, databases: ['querylens_demo'], database: 'querylens_demo', setDatabase, dropConnection });
});
afterEach(cleanup);

describe('QueryAnalysis', () => {
  it('disables both buttons without a connection or without SQL, and says to connect', () => {
    useConnection.mockReturnValue({ conn: null, databases: [], database: '', setDatabase, dropConnection });
    const { container } = mount();
    expect(text(container)).toContain('Not connected.');
    type(container);
    expect(btn(container, 'Explain plan').disabled).toBe(true);
    expect(btn(container, 'Run EXPLAIN ANALYZE').disabled).toBe(true);
  });

  it('shows an explain as an estimate: the query was not run and nothing is presented as measured', async () => {
    api.explainPlan.mockResolvedValue(plan());
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Explain plan'));
    await waitFor(() => expect(text(container)).toContain('Estimate only: the query was not run'));
    expect(api.explainPlan).toHaveBeenCalledWith(SQL, 'querylens_demo');
    expect(api.explainAnalyze).not.toHaveBeenCalled();
    expect(text(container)).not.toContain('Measured: the query was run');
    const actual = [...container.querySelectorAll('.metric-card')].find((m) => m.textContent.includes('Actual time'));
    expect(actual.querySelector('.metric-value').textContent).toBe('—');
    expect(actual.textContent).toContain('Not measured. Run EXPLAIN ANALYZE.');
    expect(actual.className).toContain('metric-muted');
  });

  it('shows the plan summary, plain-English steps, findings and table access', async () => {
    api.explainPlan.mockResolvedValue(plan());
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Explain plan'));
    await waitFor(() => expect(text(container)).toContain('No index used'));
    expect(text(container)).toContain('Full table scan: students');
    expect(text(container)).toContain('Filesort');
    expect(text(container)).toContain('MySQL reads every row of students.');
    expect(text(container)).toContain('Full table scan on students');
    expect(container.querySelector('.finding-high .badge-error').textContent).toBe('High');
    expect(container.querySelector('tr.row-bad')).toBeTruthy(); // the ALL scan row is flagged
    expect(text(container)).toContain('20,050');
    expect(text(container)).toContain('Estimates come from table statistics.');
  });

  it('shows measured time and rows only after EXPLAIN ANALYZE', async () => {
    api.explainAnalyze.mockResolvedValue(analyzed());
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Run EXPLAIN ANALYZE'));
    await waitFor(() => expect(text(container)).toContain('Measured: the query was run'));
    expect(api.explainAnalyze).toHaveBeenCalledWith(SQL, 'querylens_demo', false);
    expect(text(container)).toContain('4.25');
    expect(text(container)).toContain('Rows returned: 6,100.');
  });

  it('asks before running an expensive query, runs it only on confirm, and cancel runs nothing', async () => {
    const gate = Object.assign(new Error('costly'), { status: 409, data: { requires_confirmation: true, detail: 'MySQL expects to read about 20,050 rows.' } });
    api.explainAnalyze.mockRejectedValueOnce(gate);
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Run EXPLAIN ANALYZE'));
    await waitFor(() => expect(container.querySelector('[role="dialog"]')).toBeTruthy());
    expect(text(container)).toContain('MySQL expects to read about 20,050 rows.');
    fireEvent.click(btn(container, 'Cancel'));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(api.explainAnalyze).toHaveBeenCalledTimes(1);

    api.explainAnalyze.mockRejectedValueOnce(gate);
    fireEvent.click(btn(container, 'Run EXPLAIN ANALYZE'));
    await waitFor(() => expect(container.querySelector('[role="dialog"]')).toBeTruthy());
    api.explainAnalyze.mockResolvedValue(analyzed());
    fireEvent.click(container.querySelector('.modal-actions .btn-primary'));
    await waitFor(() => expect(text(container)).toContain('Measured: the query was run'));
    expect(api.explainAnalyze.mock.calls.at(-1)[2]).toBe(true);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('shows the server message for a failed query and treats 401 as a lost session', async () => {
    api.explainPlan.mockRejectedValue(Object.assign(new Error('Not connected.'), { status: 401 }));
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Explain plan'));
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('Not connected.'));
    expect(dropConnection).toHaveBeenCalled();

    api.explainPlan.mockRejectedValue(new Error('Unknown column nope'));
    fireEvent.click(btn(container, 'Explain plan'));
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('Unknown column nope'));
    expect(dropConnection).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.card-title .badge')).toBeNull(); // no stale result next to the error
  });

  it('says so when there is nothing to report instead of leaving a blank card', async () => {
    api.explainPlan.mockResolvedValue(plan({
      summary: { uses_index: true, indexes_used: ['PRIMARY'], full_table_scans: [], full_index_scans: [], uses_filesort: false,
        uses_temporary_table: false, uses_join_buffer: false, join_count: 0 },
      explanation: [], findings: [], tables: [], notes: [],
    }));
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Explain plan'));
    await waitFor(() => expect(text(container)).toContain('Index used: PRIMARY'));
    expect(text(container)).toContain('MySQL did not need to read any table.');
    expect(text(container)).toContain('No issues detected.');
    expect(text(container)).toContain('No tables accessed.');
  });

  it('keeps the last real plan when the user leaves the page and comes back', async () => {
    api.explainPlan.mockResolvedValue(plan());
    const first = mount();
    type(first.container);
    fireEvent.click(btn(first.container, 'Explain plan'));
    await waitFor(() => expect(text(first.container)).toContain('Estimate only'));
    cleanup();
    const second = mount();
    expect(text(second.container)).toContain('Estimate only: the query was not run');
    expect(area(second.container).value).toBe(SQL);
  });
});
