import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PerformanceComparison from './PerformanceComparison.jsx';
import * as api from '../services/api.js';
import { useConnection } from '../hooks/useConnection.js';

vi.mock('../services/api.js', () => ({
  getBenchmark: vi.fn(), getBenchmarkCandidates: vi.fn(), getBenchmarkHistory: vi.fn(), runBenchmark: vi.fn(),
}));
vi.mock('../hooks/useConnection.js', () => ({ useConnection: vi.fn() }));
// Charts and the result card have their own tests; these show which result the page handed them.
vi.mock('../components/BenchmarkCharts.jsx', () => ({ default: ({ result }) => <div data-testid="charts">{result.id}</div> }));
vi.mock('../components/BenchmarkTable.jsx', () => ({ default: ({ result }) => <div data-testid="numbers">{result.id}</div> }));
vi.mock('../components/BenchmarkResultCard.jsx', () => ({
  default: ({ result }) => <div data-testid="result" data-verdict={result.verdict}>{result.id}:{result.verdict}</div>,
}));

const dropConnection = vi.fn();
const cand = (o = {}) => ({
  optimization_id: 9, title: 'Replace YEAR()', database: 'd', original_sql: 'SELECT a', suggested_sql: 'SELECT b', status: 'APPROVED',
  equivalence: 'VERIFIED', eligible: true, blocked_reason: null, benchmark_count: 1, ...o,
});
const past = (o = {}) => ({ id: 100, measured_at: '2026-11-02 10:00:00', runs: 5, original_mean_ms: 30.8, optimized_mean_ms: 156.4,
  improvement_pct: -407.7, verdict: 'slower', ...o });
const full = (o = {}) => ({ id: 100, verdict: 'slower', runs: 5, ...o });

const mount = () => render(<MemoryRouter><PerformanceComparison /></MemoryRouter>);
const text = (c) => c.textContent;
const btn = (c, label) => [...c.querySelectorAll('button')].find((b) => b.textContent === label);
const select = (c) => c.querySelector('select');
const pick = (c, id) => fireEvent.change(select(c), { target: { value: String(id) } });

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  useConnection.mockReturnValue({ conn: { database: 'd' }, dropConnection });
  api.getBenchmarkCandidates.mockResolvedValue([cand()]);
  api.getBenchmarkHistory.mockResolvedValue([past()]);
  api.getBenchmark.mockResolvedValue(full());
});
afterEach(cleanup);

describe('PerformanceComparison', () => {
  it('explains how the measurement works, including that small differences are not called improvements', async () => {
    const { container } = mount();
    await waitFor(() => expect(select(container)).toBeTruthy());
    expect(text(container)).toContain('alternating between the two queries');
    expect(text(container)).toContain('no clear difference');
  });

  it('points to Recommendations when there is nothing to benchmark', async () => {
    api.getBenchmarkCandidates.mockResolvedValue([]);
    const { container } = mount();
    await waitFor(() => expect(text(container)).toContain('No rewrites to benchmark yet'));
    expect(select(container)).toBeNull();
  });

  it('groups rewrites into ready and not ready, and shows the selected pair with its approval and equivalence state', async () => {
    api.getBenchmarkCandidates.mockResolvedValue([cand(), cand({ optimization_id: 10, title: 'Other', eligible: false, status: 'PROPOSED',
      equivalence: 'MISMATCH', blocked_reason: 'Approve it first.' })]);
    const { container } = mount();
    await waitFor(() => expect(select(container)).toBeTruthy());
    expect([...container.querySelectorAll('optgroup')].map((g) => g.label)).toEqual(['Ready to benchmark', 'Not ready yet']);
    pick(container, 10);
    await waitFor(() => expect(text(container)).toContain('Different results'));
    expect(text(container)).toContain('Not approved');
    expect(text(container)).toContain('Approve it first.');
    expect(btn(container, 'Run benchmark').disabled).toBe(true);
  });

  it('shows the latest saved result when a rewrite is chosen, and a slower result stays slower', async () => {
    const { container } = mount();
    await waitFor(() => expect(select(container)).toBeTruthy());
    pick(container, 9);
    await waitFor(() => expect(container.querySelector('[data-testid="result"]')).toBeTruthy());
    expect(api.getBenchmarkHistory).toHaveBeenCalledWith(9);
    expect(api.getBenchmark).toHaveBeenCalledWith(100);
    expect(container.querySelector('[data-testid="result"]').dataset.verdict).toBe('slower');
    expect(container.querySelector('[data-testid="charts"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="numbers"]')).toBeTruthy();
    const row = container.querySelector('tbody tr').textContent;
    expect(row).toContain('30.8 ms');
    expect(row).toContain('156 ms'); // times are shown to three significant digits
    expect(row).toContain('-407.7%');
    expect(row).toContain('Slower'); // the saved verdict label, never softened
  });

  it('can reopen an earlier saved benchmark from the list', async () => {
    api.getBenchmarkHistory.mockResolvedValue([past(), past({ id: 99, verdict: 'faster' })]);
    api.getBenchmark.mockImplementation(async (id) => full({ id, verdict: id === 99 ? 'faster' : 'slower' }));
    const { container } = mount();
    await waitFor(() => expect(select(container)).toBeTruthy());
    pick(container, 9);
    await waitFor(() => expect(container.querySelector('[data-testid="result"]').textContent).toBe('100:slower'));
    fireEvent.click(container.querySelectorAll('tbody .link-btn')[1]);
    await waitFor(() => expect(container.querySelector('[data-testid="result"]').textContent).toBe('99:faster'));
  });

  it('does not run anything until the user confirms, and the dialog says how many runs', async () => {
    api.getBenchmarkHistory.mockResolvedValue([]);
    const { container } = mount();
    await waitFor(() => expect(select(container)).toBeTruthy());
    pick(container, 9);
    await waitFor(() => expect(btn(container, 'Run benchmark').disabled).toBe(false));
    fireEvent.click(btn(container, 'Run benchmark'));
    expect(container.querySelector('[role="dialog"]').textContent).toContain('6 times each');
    expect(api.runBenchmark).not.toHaveBeenCalled();
    fireEvent.click(btn(container, 'Cancel'));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(api.runBenchmark).not.toHaveBeenCalled();
  });

  it('clamps the number of runs to 3..20', async () => {
    const { container } = mount();
    await waitFor(() => expect(select(container)).toBeTruthy());
    pick(container, 9);
    await waitFor(() => expect(container.querySelector('.runs-input')).toBeTruthy());
    const input = container.querySelector('.runs-input');
    fireEvent.change(input, { target: { value: '1' } });
    expect(input.value).toBe('3');
    fireEvent.change(input, { target: { value: '99' } });
    expect(input.value).toBe('20');
  });

  it('runs the benchmark after confirmation, shows the new result and refreshes the saved list', async () => {
    api.getBenchmarkHistory.mockResolvedValueOnce([]).mockResolvedValue([past({ id: 101, verdict: 'no_clear_difference' })]);
    api.runBenchmark.mockResolvedValue(full({ id: 101, verdict: 'no_clear_difference' }));
    const { container } = mount();
    await waitFor(() => expect(select(container)).toBeTruthy());
    pick(container, 9);
    await waitFor(() => expect(btn(container, 'Run benchmark').disabled).toBe(false));
    fireEvent.click(btn(container, 'Run benchmark'));
    fireEvent.click(container.querySelector('.modal-actions .btn-primary'));
    await waitFor(() => expect(container.querySelector('[data-testid="result"]').textContent).toBe('101:no_clear_difference'));
    expect(api.runBenchmark).toHaveBeenCalledWith(9, 5, true);
    expect(api.getBenchmarkCandidates).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  });

  it('shows the server reason when a benchmark is refused; a 401 drops the connection', async () => {
    api.getBenchmarkHistory.mockResolvedValue([]);
    api.runBenchmark.mockRejectedValue(Object.assign(new Error('Not connected.'), { status: 401 }));
    const { container } = mount();
    await waitFor(() => expect(select(container)).toBeTruthy());
    pick(container, 9);
    await waitFor(() => expect(btn(container, 'Run benchmark').disabled).toBe(false));
    fireEvent.click(btn(container, 'Run benchmark'));
    fireEvent.click(container.querySelector('.modal-actions .btn-primary'));
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('Not connected.'));
    expect(dropConnection).toHaveBeenCalled();
    expect(container.querySelector('[data-testid="result"]')).toBeNull();
  });

  it('without a connection saved results stay visible but running is off', async () => {
    useConnection.mockReturnValue({ conn: null, dropConnection });
    const { container } = mount();
    await waitFor(() => expect(select(container)).toBeTruthy());
    expect(text(container)).toContain('Saved results can still be viewed.');
    pick(container, 9);
    await waitFor(() => expect(container.querySelector('[data-testid="result"]')).toBeTruthy());
    expect(btn(container, 'Run benchmark').disabled).toBe(true);
  });

  it('shows an error instead of an empty page when the candidate list cannot be loaded', async () => {
    api.getBenchmarkCandidates.mockRejectedValue(new Error('Could not load.'));
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('Could not load.'));
  });
});
