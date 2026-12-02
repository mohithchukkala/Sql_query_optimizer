// Converts the plan tree returned by the backend (real EXPLAIN output) into React Flow nodes and edges.
// Nothing here invents data: positions are computed, every number shown comes from the plan.

export const NODE_W = 270;
export const NODE_H = 124;
export const H_GAP = 30;
export const V_GAP = 70;

export const KIND_INFO = {
  TABLE_SCAN: { label: 'Table scan', help: 'Reads every row of the table.' },
  INDEX_SCAN: { label: 'Index scan', help: 'Reads every entry of an index, in index order.' },
  INDEX_LOOKUP: { label: 'Index lookup', help: 'Jumps straight to the matching rows using an index.' },
  INDEX_RANGE: { label: 'Index range scan', help: 'Uses an index to read only a range of rows.' },
  FILTER: { label: 'Filter', help: 'Discards rows that do not satisfy a condition.' },
  JOIN: { label: 'Join', help: 'Combines rows from two inputs.' },
  SORT: { label: 'Sort', help: 'Orders rows because no index provides the requested order.' },
  AGGREGATE: { label: 'Aggregate', help: 'Groups rows or computes COUNT/SUM/AVG and similar.' },
  LIMIT: { label: 'Limit', help: 'Stops after the requested number of rows.' },
  SUBQUERY: { label: 'Subquery', help: 'A nested SELECT evaluated as part of the query.' },
  TEMP: { label: 'Temporary / materialize', help: 'Stores intermediate rows in a temporary structure.' },
  OTHER: { label: 'Operation', help: 'Another MySQL operation.' },
};

export const FLAG_INFO = {
  full_table_scan: {
    label: 'full table scan', severity: 'bad',
    why: 'This step reads every row of a sizeable table. An index matching the filter or join column could let MySQL read far fewer rows.',
  },
  full_index_scan: {
    label: 'full index scan', severity: 'warn',
    why: 'Every entry of an index is read. Cheaper than reading the table, but it still touches every row.',
  },
  sort: {
    label: 'sort', severity: 'warn',
    why: 'Rows are sorted explicitly. An index that already returns rows in the requested order would avoid this sort.',
  },
  temporary_table: {
    label: 'temporary table', severity: 'warn',
    why: 'An internal temporary table is built, for example to group or de-duplicate rows.',
  },
  hash_join: {
    label: 'hash join', severity: 'warn',
    why: 'MySQL builds an in-memory hash table because no usable index serves this join. An index on the join column often avoids it.',
  },
  estimate_mismatch: {
    label: 'estimate far off', severity: 'warn',
    why: 'The optimizer’s row estimate differs from the measured rows by 10x or more. Outdated statistics (ANALYZE TABLE) or skewed data can cause poor plans.',
  },
  never_executed: {
    label: 'never executed', severity: 'muted',
    why: 'MySQL never needed to run this step while executing the query.',
  },
};

const WARN_FLAGS = ['full_index_scan', 'sort', 'temporary_table', 'hash_join', 'estimate_mismatch'];

/** bad (red) | warn (amber) | ok (green) | neutral | muted */
export function nodeSeverity(node) {
  const flags = node.flags || [];
  if (node.never_executed) return 'muted';
  if (flags.includes('full_table_scan')) return 'bad';
  if (WARN_FLAGS.some((f) => flags.includes(f))) return 'warn';
  const real = node.table && !node.table.startsWith('<');
  if ((node.kind === 'INDEX_LOOKUP' || node.kind === 'INDEX_RANGE') && real) return 'ok';
  return 'neutral';
}

const fmt = (v) => Number(v).toLocaleString();

/** Rows leaving a node, as shown on the edge to its parent. Actual rows (all loops) when measured, else the estimate. */
export function edgeRowsLabel(node, analyzed) {
  if (node.never_executed) return 'not executed';
  if (analyzed && node.actual_rows != null) {
    const total = Math.round(node.actual_rows * (node.loops || 1));
    return `${fmt(total)} rows`;
  }
  if (node.est_rows != null) return `~${fmt(Math.round(node.est_rows))} rows (est.)`;
  return '';
}

function edgeRowsValue(node, analyzed) {
  if (node.never_executed) return 0;
  if (analyzed && node.actual_rows != null) return node.actual_rows * (node.loops || 1);
  return node.est_rows || 0;
}

/** Tidy top-down layout: leaves get their own slot, each parent is centred over its children. */
export function layoutTree(planNodes) {
  const children = new Map();
  let root = null;
  for (const n of planNodes) {
    if (n.parent == null) {
      root = root ?? n;
    } else {
      if (!children.has(n.parent)) children.set(n.parent, []);
      children.get(n.parent).push(n);
    }
  }
  const positions = new Map();
  if (!root) return positions;

  const slot = NODE_W + H_GAP;
  const widthOf = new Map();
  const measure = (n) => {
    const kids = children.get(n.id) || [];
    const w = kids.length ? kids.reduce((s, k) => s + measure(k), 0) : slot;
    widthOf.set(n.id, Math.max(w, slot));
    return widthOf.get(n.id);
  };
  measure(root);

  const place = (n, left) => {
    const kids = children.get(n.id) || [];
    const y = n.depth * (NODE_H + V_GAP);
    if (!kids.length) {
      positions.set(n.id, { x: left + (widthOf.get(n.id) - NODE_W) / 2, y });
      return;
    }
    let cursor = left;
    for (const k of kids) {
      place(k, cursor);
      cursor += widthOf.get(k.id);
    }
    const first = positions.get(kids[0].id).x;
    const last = positions.get(kids[kids.length - 1].id).x;
    positions.set(n.id, { x: (first + last) / 2, y });
  };
  place(root, 0);
  return positions;
}

export function buildGraph(planNodes, { analyzed = false } = {}) {
  if (!planNodes || planNodes.length === 0) return { nodes: [], edges: [] };
  const positions = layoutTree(planNodes);
  const byId = new Map(planNodes.map((n) => [n.id, n]));

  const nodes = planNodes.map((n) => ({
    id: String(n.id),
    type: 'plan',
    position: positions.get(n.id) || { x: 0, y: 0 },
    data: { node: n, severity: nodeSeverity(n), analyzed },
    draggable: false,
  }));

  const edges = planNodes
    .filter((n) => n.parent != null && byId.has(n.parent))
    .map((n) => {
      const severity = nodeSeverity(n);
      const rows = edgeRowsValue(n, analyzed);
      return {
        id: `e${n.id}-${n.parent}`,
        source: String(n.id), // data flows from the child up to its parent
        target: String(n.parent),
        label: edgeRowsLabel(n, analyzed),
        type: 'smoothstep',
        data: { rows, severity },
        style: { strokeWidth: Math.min(5, 1.2 + Math.log10(rows + 1) * 0.7) },
        className: `plan-edge plan-edge-${severity}`,
      };
    });
  return { nodes, edges };
}

export function shorten(text, max = 78) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
