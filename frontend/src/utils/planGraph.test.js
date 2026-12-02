import { describe, expect, it } from 'vitest';
import { NODE_H, NODE_W, V_GAP, buildGraph, edgeRowsLabel, layoutTree, nodeSeverity } from './planGraph.js';

// Shape matches PlanNode from the backend. Structure copied from a real EXPLAIN ANALYZE of a join.
const node = (o) => ({
  operation: '', kind: 'OTHER', table: null, index: null, est_cost: null, est_rows: null,
  actual_first_row_ms: null, actual_ms: null, actual_rows: null, loops: null,
  never_executed: false, flags: [], ...o,
});

const JOIN_PLAN = [
  node({ id: 0, parent: null, depth: 0, kind: 'JOIN', operation: 'Nested loop inner join', est_rows: 1973, actual_ms: 8.55, actual_rows: 200, loops: 1 }),
  node({ id: 1, parent: 0, depth: 1, kind: 'FILTER', operation: 'Filter: (o.customer_id is not null)', est_rows: 19731, actual_rows: 20000, loops: 1 }),
  node({ id: 2, parent: 1, depth: 2, kind: 'TABLE_SCAN', table: 'o', operation: 'Table scan on o', est_rows: 19731, actual_rows: 20000, loops: 1, flags: ['full_table_scan'] }),
  node({ id: 3, parent: 0, depth: 1, kind: 'FILTER', operation: "Filter: (c.city = 'c3')", est_rows: 0.1, actual_rows: 0.01, loops: 20000 }),
  node({ id: 4, parent: 3, depth: 2, kind: 'INDEX_LOOKUP', table: 'c', index: 'PRIMARY', operation: 'Single-row index lookup on c using PRIMARY', est_rows: 1, actual_rows: 0.1, loops: 20000 }),
];

describe('buildGraph', () => {
  it('creates one node per plan node and a child-to-parent edge for each non-root node', () => {
    const { nodes, edges } = buildGraph(JOIN_PLAN);
    expect(nodes).toHaveLength(5);
    expect(edges).toHaveLength(4);
    for (const e of edges) {
      const child = JOIN_PLAN.find((n) => String(n.id) === e.source);
      expect(String(child.parent)).toBe(e.target);
    }
  });

  it('returns an empty graph for no plan instead of inventing one', () => {
    expect(buildGraph([])).toEqual({ nodes: [], edges: [] });
    expect(buildGraph(null)).toEqual({ nodes: [], edges: [] });
  });

  it('handles a single-node plan', () => {
    const { nodes, edges } = buildGraph([JOIN_PLAN[0]]);
    expect(nodes).toHaveLength(1);
    expect(edges).toHaveLength(0);
  });

  it('puts the severity of each node into its data', () => {
    const { nodes } = buildGraph(JOIN_PLAN);
    const sev = Object.fromEntries(nodes.map((n) => [n.id, n.data.severity]));
    expect(sev).toEqual({ 0: 'neutral', 1: 'neutral', 2: 'bad', 3: 'neutral', 4: 'ok' });
  });
});

describe('layoutTree', () => {
  const pos = layoutTree(JOIN_PLAN);

  it('places the root at the top and each level below its parent', () => {
    expect(pos.get(0).y).toBe(0);
    expect(pos.get(1).y).toBe(NODE_H + V_GAP);
    expect(pos.get(2).y).toBe(2 * (NODE_H + V_GAP));
  });

  it('centres a parent over its first and last child', () => {
    expect(pos.get(0).x).toBeCloseTo((pos.get(1).x + pos.get(3).x) / 2);
  });

  it('never overlaps two nodes on the same level', () => {
    const byY = new Map();
    for (const p of pos.values()) byY.set(p.y, [...(byY.get(p.y) || []), p.x].sort((a, b) => a - b));
    for (const xs of byY.values()) {
      for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(NODE_W);
    }
  });
});

describe('nodeSeverity', () => {
  it('flags full scans as bad and sorts/temp tables/hash joins as warnings', () => {
    expect(nodeSeverity(node({ flags: ['full_table_scan'] }))).toBe('bad');
    expect(nodeSeverity(node({ flags: ['sort'] }))).toBe('warn');
    expect(nodeSeverity(node({ flags: ['temporary_table'] }))).toBe('warn');
    expect(nodeSeverity(node({ flags: ['hash_join'] }))).toBe('warn');
    expect(nodeSeverity(node({ flags: ['estimate_mismatch'] }))).toBe('warn');
  });

  it('marks index lookups on real tables as ok but not lookups on derived tables', () => {
    expect(nodeSeverity(node({ kind: 'INDEX_LOOKUP', table: 'c' }))).toBe('ok');
    expect(nodeSeverity(node({ kind: 'INDEX_RANGE', table: 'c' }))).toBe('ok');
    expect(nodeSeverity(node({ kind: 'INDEX_LOOKUP', table: '<subquery2>' }))).toBe('neutral');
  });

  it('mutes steps that never ran, even if they would otherwise be flagged', () => {
    expect(nodeSeverity(node({ never_executed: true, flags: ['full_table_scan'] }))).toBe('muted');
  });

  it('treats plain operators as neutral', () => {
    expect(nodeSeverity(node({ kind: 'FILTER' }))).toBe('neutral');
  });
});

describe('edgeRowsLabel', () => {
  const scan = JOIN_PLAN[2];
  const lookup = JOIN_PLAN[4];

  it('labels estimates as estimates', () => {
    expect(edgeRowsLabel(scan, false)).toBe(`~${(19731).toLocaleString()} rows (est.)`);
  });

  it('uses measured rows multiplied by loops after EXPLAIN ANALYZE', () => {
    expect(edgeRowsLabel(scan, true)).toBe(`${(20000).toLocaleString()} rows`);
    expect(edgeRowsLabel(lookup, true)).toBe(`${(2000).toLocaleString()} rows`); // 0.1 x 20000 loops
  });

  it('falls back to the estimate when a node has no measurement', () => {
    expect(edgeRowsLabel(node({ est_rows: 50 }), true)).toBe('~50 rows (est.)');
  });

  it('says so when a step never ran', () => {
    expect(edgeRowsLabel(node({ never_executed: true }), true)).toBe('not executed');
  });
});
