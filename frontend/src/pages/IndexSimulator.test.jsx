import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import IndexSimulator from './IndexSimulator.jsx';
import * as api from '../services/api.js';
import { useConnection } from '../hooks/useConnection.js';

vi.mock('../services/api.js', () => ({
  getSimulatorCandidates: vi.fn(), getSimulatorPreview: vi.fn(), runSimulation: vi.fn(), dropSimulatedIndex: vi.fn(),
  getBenchmark: vi.fn(), getBenchmarkHistory: vi.fn(),
}));
vi.mock('../hooks/useConnection.js', () => ({ useConnection: vi.fn() }));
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

const dropConnection = vi.fn();
const CREATE = 'CREATE INDEX `idx_orders_customer_id` ON `orders` (`customer_id`) ALGORITHM=INPLACE LOCK=NONE';
const DROP = 'DROP INDEX `idx_orders_customer_id` ON `orders` ALGORITHM=INPLACE LOCK=NONE';

const candidate = (o = {}) => ({
  optimization_id: 7, index_name: 'idx_orders_customer_id', table: 'orders', columns: ['customer_id'], database: 'shop',
  query_text: 'SELECT id FROM orders WHERE customer_id = 7', status: 'APPROVED', benefit_level: 'high', simulation_count: 0, last_simulation: null, ...o,
});
const preview = (o = {}) => ({
  optimization_id: 7, database: 'shop', table: 'orders', index_name: 'idx_orders_customer_id', columns: ['customer_id'],
  query_text: 'SELECT id FROM orders WHERE customer_id = 7', status: 'APPROVED', create_statement: CREATE, drop_statement: DROP,
  table_exists: true, engine: 'InnoDB', table_rows_estimate: 100000, existing_indexes: [{ name: 'PRIMARY', columns: ['id'] }],
  index_exists_now: false, created_by_querylens: false, conflicts: [], can_simulate: true, can_drop: false, blocked_reason: null,
  limits: { max_table_rows: 5000000, lock_wait_seconds: 10, query_timeout_seconds: 10, max_compare_rows: 20000, default_runs: 5 }, ...o,
});
const side = (o = {}) => ({
  label: 'original', sql: 'SELECT 1', rows_returned: 20, est_rows_examined: 100000, actual_rows_read: 100000, explain_analyze_ms: 30,
  indexes_used: [], full_table_scans: ['orders'], full_index_scans: [], uses_filesort: false, uses_temporary_table: false,
  access: [{ table: 'orders', access_type: 'ALL', key: null }],
  stats: { runs_ms: [30, 31, 29, 30, 32], warmup_ms: [60], mean_ms: 30.4, median_ms: 30, min_ms: 29, max_ms: 32, stdev_ms: 1.1, cv_pct: 3.6 }, ...o,
});
const after = (o = {}) => side({
  label: 'optimized', rows_returned: 20, est_rows_examined: 20, actual_rows_read: 20, indexes_used: ['orders.idx_orders_customer_id'], full_table_scans: [],
  access: [{ table: 'orders', access_type: 'ref', key: 'idx_orders_customer_id' }],
  stats: { runs_ms: [0.4, 0.5, 0.4, 0.45, 0.5], warmup_ms: [3], mean_ms: 0.45, median_ms: 0.45, min_ms: 0.4, max_ms: 0.5, stdev_ms: 0.04, cv_pct: 8.9 }, ...o,
});
const simResult = (o = {}) => ({
  id: 31, optimization_id: 7, database: 'shop', measured_at: '2026-11-02 12:00:00', runs: 5, warmup_runs: 1, original: side(), optimized: after(),
  verdict: 'faster', improvement_pct: 98.5, median_improvement_pct: 98.5, speedup: 67.6, delta_ms: 29.9, significant: true, rows_match: true,
  stopped_early: false, explanation: 'Over 5 measured runs the query averaged 0.45 ms with the index against 30.4 ms without it.',
  caveats: ['The cost of keeping the index up to date (slower INSERT, UPDATE and DELETE) and its disk space were NOT measured; every extra index has both costs.'],
  kind: 'INDEX', index_name: 'idx_orders_customer_id', index_table: 'orders', index_columns: ['customer_id'], create_sql: CREATE,
  results_identical: true, results_note: 'Same results before and after the index: 20 rows, same columns. Checked on the current data only.', ...o,
});

const text = (c) => c.textContent;
const button = (c, label) => [...c.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
const mount = () => render(<MemoryRouter><IndexSimulator /></MemoryRouter>);
const choose = async (container) => {
  await waitFor(() => expect(container.querySelector('select')).toBeTruthy());
  fireEvent.change(container.querySelector('select'), { target: { value: '7' } });
};
const fail = (status, message, data) => Object.assign(new Error(message), { status, data });

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  useConnection.mockReturnValue({ conn: { database: 'shop' }, dropConnection });
  api.getSimulatorCandidates.mockResolvedValue([candidate()]);
  api.getSimulatorPreview.mockResolvedValue(preview());
  api.getBenchmarkHistory.mockResolvedValue([]);
  api.getBenchmark.mockResolvedValue(simResult());
  api.runSimulation.mockResolvedValue(simResult());
  api.dropSimulatedIndex.mockResolvedValue({ optimization_id: 7, status: 'APPROVED', dropped: true, message: 'The index "idx_orders_customer_id" was dropped.' });
});
afterEach(cleanup);

describe('IndexSimulator before anything is run', () => {
  it('warns up front that the page changes the database and lists the protections', async () => {
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('select')).toBeTruthy());
    const t = text(container);
    expect(t).toContain('This page changes your database');
    expect(t).toContain('ALGORITHM=INPLACE, LOCK=NONE');
    expect(t).toContain('no index is created');
    expect(t).toContain('INDEX privilege');
    expect(t).toContain('not measured');
    expect(t).toContain('never drops an index on its own');
  });

  it('says what to do when no index has been approved', async () => {
    api.getSimulatorCandidates.mockResolvedValue([]);
    const { container } = mount();
    await waitFor(() => expect(text(container)).toContain('No approved index recommendations'));
    expect(container.querySelector('a[href="/recommendations"]')).toBeTruthy();
    expect(container.querySelector('select')).toBeNull();
  });

  it('shows the exact statement, the table size and the existing indexes once an index is chosen, and changes nothing', async () => {
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(text(container)).toContain('Statement QueryLens would run'));
    expect(text(container)).toContain(CREATE);
    expect(text(container)).toContain(`about ${(100000).toLocaleString()} rows`);   // grouping depends on the browser locale
    expect(text(container)).toContain('PRIMARY (id)');
    expect(text(container)).toContain(DROP);
    expect(api.getSimulatorPreview).toHaveBeenCalledWith(7);
    expect(api.runSimulation).not.toHaveBeenCalled();
    expect(api.dropSimulatedIndex).not.toHaveBeenCalled();
  });

  it('needs a connection: with none there is no preview and no way to run', async () => {
    useConnection.mockReturnValue({ conn: null, dropConnection });
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(text(container)).toContain('Not connected'));
    expect(api.getSimulatorPreview).not.toHaveBeenCalled();
    expect(button(container, 'Create index and measure')).toBeUndefined();
  });

  it('shows every conflict and keeps Run disabled', async () => {
    api.getSimulatorPreview.mockResolvedValue(preview({
      can_simulate: false, conflicts: [{ code: 'name_exists', message: "An index named 'idx_orders_customer_id' already exists on 'orders'." }],
    }));
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(text(container)).toContain('already exists on'));
    expect(button(container, 'Create index and measure').disabled).toBe(true);
  });

  it('keeps the runs between 3 and 20', async () => {
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(container.querySelector('input[type=number]')).toBeTruthy());
    const input = container.querySelector('input[type=number]');
    fireEvent.change(input, { target: { value: '99' } });
    expect(input.value).toBe('20');
    fireEvent.change(input, { target: { value: '1' } });
    expect(input.value).toBe('3');
  });
});

describe('confirmation', () => {
  it('shows the exact statement and creates nothing until Confirm; Cancel leaves everything alone', async () => {
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(button(container, 'Create index and measure')).toBeTruthy());
    fireEvent.click(button(container, 'Create index and measure'));
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain(CREATE);
    expect(dialog.textContent).toContain('stays in your database');
    expect(dialog.textContent).toContain('1 warm-up and 5 measured');
    expect(api.runSimulation).not.toHaveBeenCalled();
    fireEvent.click(button(dialog, 'Cancel'));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(api.runSimulation).not.toHaveBeenCalled();
  });

  it('runs with confirm=true only after Confirm, then shows the measured result and that the index now exists', async () => {
    api.getSimulatorPreview
      .mockResolvedValueOnce(preview())
      .mockResolvedValue(preview({ status: 'APPLIED', can_simulate: false, can_drop: true, index_exists_now: true, created_by_querylens: true }));
    api.getSimulatorCandidates.mockResolvedValueOnce([candidate()]).mockResolvedValue([candidate({ status: 'APPLIED', simulation_count: 1 })]);
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(button(container, 'Create index and measure')).toBeTruthy());
    fireEvent.click(button(container, 'Create index and measure'));
    fireEvent.click(button(container.querySelector('[role="dialog"]'), 'Create index and measure'));
    await waitFor(() => expect(api.runSimulation).toHaveBeenCalledWith(7, 5, true));
    await waitFor(() => expect(text(container)).toContain('now exists in shop'));
    const t = text(container);
    expect(t).toContain('It stays there until you drop it');
    expect(t).toContain('Faster');
    expect(t).toContain('98.5%');
    expect(t).toContain('before the index, average of 5 runs');
    expect(t).toContain('after the index, average of 5 runs');
    expect(t).toContain('Same results before and after');
    expect(t).toContain('replaced by a lookup using "idx_orders_customer_id"');
    expect(t).toContain('NOT measured');
    // the state was re-read from the server: the Drop button is now offered
    await waitFor(() => expect(button(container, 'Drop index')).toBeTruthy());
  });
});

describe('honest results', () => {
  const run = async (container) => {
    await choose(container);
    await waitFor(() => expect(button(container, 'Create index and measure')).toBeTruthy());
    fireEvent.click(button(container, 'Create index and measure'));
    fireEvent.click(button(container.querySelector('[role="dialog"]'), 'Create index and measure'));
    await waitFor(() => expect(api.runSimulation).toHaveBeenCalled());
  };

  it('a slower index is shown as Slower and never as a win', async () => {
    api.runSimulation.mockResolvedValue(simResult({
      verdict: 'slower', improvement_pct: -100, median_improvement_pct: -100, speedup: 0.5, significant: true,
      explanation: 'Over 5 measured runs the query averaged 20 ms with the index against 10 ms without it: 100% SLOWER. This index did not help this query on this data.',
    }));
    const { container } = mount();
    await run(container);
    await waitFor(() => expect(text(container)).toContain('SLOWER'));
    const t = text(container);
    expect(t).toContain('Slower');
    expect(t).not.toContain('Faster');
    expect(container.querySelector('.hero-slower')).toBeTruthy();
  });

  it('no clear difference says so and shows no percentage headline', async () => {
    api.runSimulation.mockResolvedValue(simResult({
      verdict: 'no_clear_difference', improvement_pct: 1.2, significant: false, explanation: 'No improvement can be claimed.',
    }));
    const { container } = mount();
    await run(container);
    await waitFor(() => expect(container.querySelector('.hero-no_clear_difference')).toBeTruthy());
    expect(container.querySelector('.hero-figure').textContent).toBe('No clear difference');
  });

  it('different results are flagged in red and an unused index is called out', async () => {
    api.runSimulation.mockResolvedValue(simResult({
      verdict: 'insufficient_data', results_identical: false, rows_match: false, optimized: after({ indexes_used: [], full_table_scans: ['orders'], access: [{ table: 'orders', access_type: 'ALL', key: null }] }),
      results_note: 'The results DIFFER before and after the index (before 20 rows, after 21 rows).', explanation: 'The query returned different results before and after the index.',
    }));
    const { container } = mount();
    await run(container);
    await waitFor(() => expect(text(container)).toContain('Different results'));
    expect(container.querySelector('.badge-error')).toBeTruthy();
    expect(text(container)).toContain('did not use the new index');
    expect(text(container)).toContain('No result');
  });

  it('shows a saved result when an index is chosen, without running anything', async () => {
    api.getBenchmarkHistory.mockResolvedValue([{ id: 31, measured_at: '2026-11-02 12:00:00', runs: 5, original_mean_ms: 30.4, optimized_mean_ms: 0.45, improvement_pct: 98.5, verdict: 'faster' }]);
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(text(container)).toContain('Earlier simulations of this index'));
    expect(api.getBenchmark).toHaveBeenCalledWith(31);
    await waitFor(() => expect(text(container)).toContain('98.5%'));
    expect(api.runSimulation).not.toHaveBeenCalled();
  });
});

describe('failures are reported with the real state', () => {
  it('after a failure with the index created, shows the server message and offers Drop from the refreshed state', async () => {
    api.runSimulation.mockRejectedValue(fail(502, 'The index \'idx_orders_customer_id\' was created, but measuring the query after it failed: boom No result was saved. The index is still in your database; use Drop index to remove it.',
      { reason: 'failed', index_created: true, status: 'APPLIED' }));
    api.getSimulatorPreview
      .mockResolvedValueOnce(preview())
      .mockResolvedValue(preview({ status: 'APPLIED', can_simulate: false, can_drop: true, index_exists_now: true, created_by_querylens: true }));
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(button(container, 'Create index and measure')).toBeTruthy());
    fireEvent.click(button(container, 'Create index and measure'));
    fireEvent.click(button(container.querySelector('[role="dialog"]'), 'Create index and measure'));
    await waitFor(() => expect(container.querySelector('.alert-error')).toBeTruthy());
    expect(container.querySelector('.alert-error').textContent).toContain('still in your database');
    expect(container.querySelector('.hero')).toBeNull();   // no result was invented
    await waitFor(() => expect(button(container, 'Drop index')).toBeTruthy());
  });

  it('a refused request (409) is a warning that nothing changed, and the preview is refreshed', async () => {
    api.runSimulation.mockRejectedValue(fail(409, 'An index named x already exists. No index was created.', { reason: 'name_exists' }));
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(button(container, 'Create index and measure')).toBeTruthy());
    const before = api.getSimulatorPreview.mock.calls.length;
    fireEvent.click(button(container, 'Create index and measure'));
    fireEvent.click(button(container.querySelector('[role="dialog"]'), 'Create index and measure'));
    await waitFor(() => expect(container.querySelector('.alert-warn[role="alert"]')).toBeTruthy());
    expect(container.querySelector('.alert-warn[role="alert"]').textContent).toContain('No index was created');
    await waitFor(() => expect(api.getSimulatorPreview.mock.calls.length).toBeGreaterThan(before));
  });

  it('an expired connection drops the connection', async () => {
    api.runSimulation.mockRejectedValue(fail(401, 'Not connected. Connect to a database first.', {}));
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(button(container, 'Create index and measure')).toBeTruthy());
    fireEvent.click(button(container, 'Create index and measure'));
    fireEvent.click(button(container.querySelector('[role="dialog"]'), 'Create index and measure'));
    await waitFor(() => expect(dropConnection).toHaveBeenCalled());
  });
});

describe('dropping', () => {
  const applied = (o = {}) => preview({ status: 'APPLIED', can_simulate: false, can_drop: true, index_exists_now: true, created_by_querylens: true, ...o });

  it('asks first with the exact DROP statement, and drops only after Confirm', async () => {
    api.getSimulatorCandidates.mockResolvedValue([candidate({ status: 'APPLIED' })]);
    api.getSimulatorPreview.mockResolvedValue(applied());
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(button(container, 'Drop index')).toBeTruthy());
    fireEvent.click(button(container, 'Drop index'));
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain(DROP);
    expect(dialog.textContent).toContain('saved simulation results are kept');
    expect(api.dropSimulatedIndex).not.toHaveBeenCalled();
    fireEvent.click(button(dialog, 'Drop index'));
    await waitFor(() => expect(api.dropSimulatedIndex).toHaveBeenCalledWith(7, true));
    await waitFor(() => expect(text(container)).toContain('was dropped'));
  });

  it('offers Reset status instead when the index is already gone, and says nothing will be dropped', async () => {
    api.getSimulatorCandidates.mockResolvedValue([candidate({ status: 'APPLIED' })]);
    api.getSimulatorPreview.mockResolvedValue(applied({ index_exists_now: false, created_by_querylens: false, blocked_reason: 'The index is no longer in the database.' }));
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(button(container, 'Reset status')).toBeTruthy());
    expect(button(container, 'Drop index')).toBeUndefined();
    fireEvent.click(button(container, 'Reset status'));
    expect(container.querySelector('[role="dialog"]').textContent).toContain('Nothing will be dropped');
  });

  it('Cancel on the drop dialog drops nothing', async () => {
    api.getSimulatorCandidates.mockResolvedValue([candidate({ status: 'APPLIED' })]);
    api.getSimulatorPreview.mockResolvedValue(applied());
    const { container } = mount();
    await choose(container);
    await waitFor(() => expect(button(container, 'Drop index')).toBeTruthy());
    fireEvent.click(button(container, 'Drop index'));
    fireEvent.click(button(container.querySelector('[role="dialog"]'), 'Cancel'));
    expect(api.dropSimulatedIndex).not.toHaveBeenCalled();
  });
});
