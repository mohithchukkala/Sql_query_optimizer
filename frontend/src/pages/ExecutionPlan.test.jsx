import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ExecutionPlan from './ExecutionPlan.jsx';
import * as api from '../services/api.js';
import { useConnection } from '../hooks/useConnection.js';

vi.mock('../services/api.js', () => ({ explainPlan: vi.fn(), explainAnalyze: vi.fn() }));
vi.mock('../hooks/useConnection.js', () => ({ useConnection: vi.fn() }));
// React Flow needs real layout; these stand-ins expose the props the page is responsible for.
vi.mock('../components/PlanGraph.jsx', () => ({
  default: ({ planNodes, analyzed, selectedId, onSelect }) => (
    <div data-testid="graph" data-analyzed={String(analyzed)} data-selected={String(selectedId)}>
      {planNodes.map((n) => <button key={n.id} data-node={n.id} onClick={() => onSelect(n.id)}>{n.operation}</button>)}
    </div>
  ),
}));
vi.mock('../components/PlanInspector.jsx', () => ({
  default: ({ node }) => <div data-testid="inspector">{node ? `selected ${node.operation}` : 'nothing selected'}</div>,
}));
vi.mock('../components/PlanLegend.jsx', () => ({ default: () => <div data-testid="legend" /> }));

const SQL = 'SELECT * FROM students WHERE gpa > 3';
const dropConnection = vi.fn();
const tree = [{ id: 1, operation: 'Table scan on students' }, { id: 2, operation: 'Filter: gpa > 3' }];
const plan = (o = {}) => ({
  mode: 'estimate', estimated: { query_cost: 2041.5 }, actual: null, tables: [], tree, notes: ['n'], ...o,
});

const mount = () => render(<MemoryRouter><ExecutionPlan /></MemoryRouter>);
const text = (c) => c.textContent;
const btn = (c, label) => [...c.querySelectorAll('button')].find((b) => b.textContent === label);
const type = (c, v = SQL) => fireEvent.change(c.querySelector('textarea'), { target: { value: v } });

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  useConnection.mockReturnValue({ conn: { database: 'd' }, databases: ['d'], database: 'd', setDatabase: vi.fn(), dropConnection });
});
afterEach(cleanup);

describe('ExecutionPlan', () => {
  it('draws nothing before there is a real plan and says why', () => {
    const { container } = mount();
    expect(text(container)).toContain('No plan to show yet');
    expect(text(container)).toContain('Nothing is drawn until MySQL returns a real plan.');
    expect(container.querySelector('[data-testid="graph"]')).toBeNull();
  });

  it('needs a connection and SQL before it will ask MySQL for a plan', () => {
    useConnection.mockReturnValue({ conn: null, databases: [], database: '', setDatabase: vi.fn(), dropConnection });
    const { container } = mount();
    type(container);
    expect(text(container)).toContain('Not connected.');
    expect(btn(container, 'Show plan').disabled).toBe(true);
  });

  it('draws the plan from an estimate and labels it as not run', async () => {
    api.explainPlan.mockResolvedValue(plan());
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Show plan'));
    await waitFor(() => expect(container.querySelector('[data-testid="graph"]')).toBeTruthy());
    expect(api.explainPlan).toHaveBeenCalledWith(SQL, 'd');
    expect(container.querySelector('[data-testid="graph"]').dataset.analyzed).toBe('false');
    expect(text(container)).toContain('Estimate only: the query was not run');
    expect(text(container)).toContain('2 operations · estimated cost 2041.5 (optimizer units, not time)');
    expect(text(container)).not.toContain(' · measured time');
    expect(container.querySelector('[data-testid="legend"]')).toBeTruthy();
  });

  it('adds the measured time after EXPLAIN ANALYZE', async () => {
    api.explainAnalyze.mockResolvedValue(plan({ mode: 'analyze', actual: { time_ms: 4.25 } }));
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Show plan with EXPLAIN ANALYZE'));
    await waitFor(() => expect(text(container)).toContain('Measured: the query was run'));
    expect(api.explainAnalyze).toHaveBeenCalledWith(SQL, 'd', false);
    expect(text(container)).toContain(' · measured time 4.25 ms');
    expect(container.querySelector('[data-testid="graph"]').dataset.analyzed).toBe('true');
  });

  it('selects a node for the inspector and clears the selection when the plan is redrawn', async () => {
    api.explainPlan.mockResolvedValue(plan());
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Show plan'));
    await waitFor(() => expect(container.querySelector('[data-node="2"]')).toBeTruthy());
    expect(container.querySelector('[data-testid="inspector"]').textContent).toBe('nothing selected');
    fireEvent.click(container.querySelector('[data-node="2"]'));
    expect(container.querySelector('[data-testid="inspector"]').textContent).toBe('selected Filter: gpa > 3');
    fireEvent.click(btn(container, 'Show plan'));
    await waitFor(() => expect(container.querySelector('[data-testid="inspector"]').textContent).toBe('nothing selected'));
  });

  it('warns when the diagram is for an earlier query than the one now typed', async () => {
    api.explainPlan.mockResolvedValue(plan());
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Show plan'));
    await waitFor(() => expect(container.querySelector('[data-testid="graph"]')).toBeTruthy());
    expect(text(container)).not.toContain('earlier query');
    type(container, 'SELECT 2');
    expect(text(container)).toContain('The diagram is for an earlier query.');
  });

  it('says so, with the reason, when MySQL returned no operator tree', async () => {
    api.explainPlan.mockResolvedValue(plan({ tree: [], notes: ['This server has no tree format.'] }));
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Show plan'));
    await waitFor(() => expect(text(container)).toContain('MySQL returned no operator tree for this query. This server has no tree format.'));
    expect(container.querySelector('[data-testid="graph"]')).toBeNull();
  });

  it('shows an error and no diagram when the query fails; a 401 drops the connection', async () => {
    api.explainPlan.mockRejectedValue(Object.assign(new Error('Not connected.'), { status: 401 }));
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Show plan'));
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('Not connected.'));
    expect(dropConnection).toHaveBeenCalled();
    expect(container.querySelector('[data-testid="graph"]')).toBeNull();
  });

  it('asks before an expensive EXPLAIN ANALYZE and runs it only after the user confirms', async () => {
    api.explainAnalyze.mockRejectedValueOnce(Object.assign(new Error('costly'), {
      status: 409, data: { requires_confirmation: true, detail: 'About 20,050 rows.' } }));
    const { container } = mount();
    type(container);
    fireEvent.click(btn(container, 'Show plan with EXPLAIN ANALYZE'));
    await waitFor(() => expect(container.querySelector('[role="dialog"]')).toBeTruthy());
    expect(text(container)).toContain('About 20,050 rows.');
    expect(api.explainAnalyze).toHaveBeenCalledTimes(1);
    api.explainAnalyze.mockResolvedValue(plan({ mode: 'analyze', actual: { time_ms: 1 } }));
    fireEvent.click(container.querySelector('.modal-actions .btn-primary'));
    await waitFor(() => expect(text(container)).toContain('Measured: the query was run'));
    expect(api.explainAnalyze.mock.calls.at(-1)[2]).toBe(true);
  });
});
