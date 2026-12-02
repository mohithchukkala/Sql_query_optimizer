import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import PlanGraph from './PlanGraph.jsx';

// React Flow measures the DOM; jsdom has no layout engine, so provide the browser APIs it expects.
beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.DOMMatrixReadOnly = class { constructor() { this.m22 = 1; } };
});
afterEach(cleanup);

const node = (o) => ({
  parent: null, depth: 0, kind: 'OTHER', table: null, index: null, operation: '', est_cost: 10, est_rows: 100,
  actual_first_row_ms: null, actual_ms: null, actual_rows: null, loops: null, never_executed: false, flags: [], ...o,
});

const PLAN = [
  node({ id: 0, kind: 'FILTER', operation: 'Filter: (e.department_id = 10)' }),
  node({ id: 1, parent: 0, depth: 1, kind: 'TABLE_SCAN', table: 'employees', operation: 'Table scan on employees', est_rows: 199174, flags: ['full_table_scan'] }),
];

describe('PlanGraph', () => {
  it('renders one card per plan node, with the real operation text and highlighting', () => {
    const { container } = render(<PlanGraph planNodes={PLAN} analyzed={false} selectedId={null} onSelect={() => {}} />);
    const cards = container.querySelectorAll('.plan-card');
    expect(cards).toHaveLength(2);
    const text = container.textContent;
    expect(text).toContain('Filter: (e.department_id = 10)');
    expect(text).toContain('Table scan on employees');
    expect(text).toContain('full table scan');
    expect(container.querySelectorAll('.plan-card.plan-bad')).toHaveLength(1);
  });

  it('shows only estimates (no actual line) before EXPLAIN ANALYZE', () => {
    const { container } = render(<PlanGraph planNodes={PLAN} analyzed={false} selectedId={null} onSelect={() => {}} />);
    expect(container.textContent).not.toContain('actual');
  });

  it('renders nothing for an empty plan', () => {
    const { container } = render(<PlanGraph planNodes={[]} analyzed={false} selectedId={null} onSelect={() => {}} />);
    expect(container.querySelectorAll('.plan-card')).toHaveLength(0);
  });
});
