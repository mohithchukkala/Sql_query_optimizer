import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import PlanInspector from './PlanInspector.jsx';
import PlanLegend from './PlanLegend.jsx';

afterEach(cleanup);

const node = (o) => ({
  id: 2, parent: 0, depth: 1, kind: 'TABLE_SCAN', table: 'o', index: null, operation: 'Table scan on o',
  est_cost: 1997, est_rows: 19731, actual_first_row_ms: 0.188, actual_ms: 3.45, actual_rows: 20000, loops: 1,
  never_executed: false, flags: ['full_table_scan'], ...o,
});
const root = { ...node({ id: 0, parent: null, depth: 0, kind: 'JOIN', operation: 'Nested loop inner join', table: null, flags: [] }) };
const tables = [{
  position: 1, table: 'o', access_type: 'ALL', possible_keys: [], key: null, used_key_parts: [], est_filtered_pct: 100,
  attached_condition: '(o.customer_id is not null)', covering_index: false,
}];

describe('PlanInspector', () => {
  it('asks the user to click a node when nothing is selected', () => {
    const { container } = render(<PlanInspector node={null} tables={[]} nodes={[]} analyzed={false} />);
    expect(container.textContent).toContain('Click a node');
  });

  it('shows table access details joined from the same plan', () => {
    const { container } = render(<PlanInspector node={node()} tables={tables} nodes={[root, node()]} analyzed />);
    const text = container.textContent;
    expect(text).toContain('Table scan on o');
    expect(text).toContain('ALL');
    expect(text).toContain('(o.customer_id is not null)');
    expect(text).toContain('Nested loop inner join'); // the parent it feeds into
  });

  it('explains why a flagged node is highlighted', () => {
    const { container } = render(<PlanInspector node={node()} tables={tables} nodes={[root, node()]} analyzed />);
    expect(container.textContent).toContain('Why this node is highlighted');
    expect(container.textContent).toContain('full table scan');
  });

  it('keeps estimated and measured figures apart and totals rows over loops', () => {
    const lookup = node({ id: 4, kind: 'INDEX_LOOKUP', table: 'c', index: 'PRIMARY', flags: [], est_rows: 1, actual_rows: 0.1, loops: 20000 });
    const { container } = render(<PlanInspector node={lookup} tables={[]} nodes={[root, lookup]} analyzed />);
    const text = container.textContent;
    expect(text).toContain('Estimated (optimizer)');
    expect(text).toContain('not time');
    expect(text).toContain('Actual (measured)');
    expect(text).toContain(`${(2000).toLocaleString()} rows in total`);
  });

  it('does not invent actual numbers in estimate mode', () => {
    const est = node({ actual_ms: null, actual_rows: null, loops: null, actual_first_row_ms: null });
    const { container } = render(<PlanInspector node={est} tables={tables} nodes={[root, est]} analyzed={false} />);
    expect(container.textContent).toContain('Not measured');
    expect(container.textContent).not.toContain('rows in total');
  });

  it('says a skipped step never ran', () => {
    const skipped = node({ never_executed: true, actual_rows: null, flags: [] });
    const { container } = render(<PlanInspector node={skipped} tables={[]} nodes={[root, skipped]} analyzed />);
    expect(container.textContent).toContain('never ran');
  });
});

describe('PlanLegend', () => {
  it('explains colours, arrows and the estimated-versus-actual distinction', () => {
    const { container } = render(<PlanLegend />);
    const text = container.textContent;
    for (const s of ['Likely inefficient', 'Worth a look', 'Uses an index', 'Not executed', 'est.', 'actual', 'data flows upward']) {
      expect(text).toContain(s);
    }
  });
});
