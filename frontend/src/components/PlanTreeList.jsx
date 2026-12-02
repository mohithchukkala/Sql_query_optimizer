const FLAG_LABELS = {
  full_table_scan: ['full table scan', 'badge-error'],
  full_index_scan: ['full index scan', 'badge-warn'],
  sort: ['sort', 'badge-warn'],
  temporary_table: ['temporary table', 'badge-warn'],
  hash_join: ['hash join', 'badge-warn'],
  estimate_mismatch: ['estimate far off', 'badge-warn'],
  never_executed: ['never executed', 'badge-ok'],
};

const num = (v, digits = 0) => (v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: digits }));

/**
 * The EXPLAIN operator tree as an indented outline. Every number comes from MySQL.
 * Estimated columns are optimizer guesses; actual columns exist only after EXPLAIN ANALYZE.
 */
export default function PlanTreeList({ nodes, analyzed }) {
  return (
    <div className="table-wrap">
      <table className="table plan-tree">
        <thead>
          <tr>
            <th>Operation</th>
            <th title="Optimizer cost units, not time">Est. cost</th>
            <th>Est. rows</th>
            {analyzed && <th title="Milliseconds until the last row, per loop">Actual ms</th>}
            {analyzed && <th>Actual rows</th>}
            {analyzed && <th>Loops</th>}
          </tr>
        </thead>
        <tbody>
          {nodes.map((n) => (
            <tr key={n.id} className={n.flags.includes('full_table_scan') ? 'row-bad' : ''}>
              <td style={{ paddingLeft: `${8 + n.depth * 22}px` }}>
                <span className="tree-branch">{n.depth > 0 ? '└ ' : ''}</span>
                <code>{n.operation}</code>
                {n.flags.map((f) => {
                  const [label, cls] = FLAG_LABELS[f] || [f, 'badge-warn'];
                  return <span key={f} className={`badge ${cls}`}>{label}</span>;
                })}
              </td>
              <td>{num(n.est_cost, 1)}</td>
              <td>{num(n.est_rows)}</td>
              {analyzed && <td>{n.never_executed ? '—' : num(n.actual_ms, 3)}</td>}
              {analyzed && <td>{n.never_executed ? '—' : num(n.actual_rows, 2)}</td>}
              {analyzed && <td>{n.never_executed ? '—' : num(n.loops)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
