import { FLAG_INFO, KIND_INFO } from '../utils/planGraph.js';

const num = (v, d = 0) => (v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d }));

function Row({ label, children }) {
  return (
    <tr>
      <th className="struct-label">{label}</th>
      <td>{children}</td>
    </tr>
  );
}

/** Details of the selected plan node. `tables` are the JSON table-access records from the same plan. */
export default function PlanInspector({ node, tables = [], nodes = [], analyzed }) {
  if (!node) {
    return (
      <div className="card inspector">
        <div className="card-title">Node details</div>
        <p className="muted">Click a node in the diagram to inspect it.</p>
      </div>
    );
  }

  const info = KIND_INFO[node.kind] || KIND_INFO.OTHER;
  const access = node.table ? tables.find((t) => t.table === node.table) : null;
  const parent = node.parent != null ? nodes.find((n) => n.id === node.parent) : null;
  const children = nodes.filter((n) => n.parent === node.id);
  const measured = analyzed && !node.never_executed && node.actual_rows != null;

  return (
    <div className="card inspector">
      <div className="card-title">Node details</div>
      <table className="table struct-table">
        <tbody>
          <Row label="Operation"><strong>{info.label}</strong><p className="muted small">{info.help}</p></Row>
          <Row label="MySQL says"><code>{node.operation}</code></Row>
          {node.table && <Row label="Table"><code>{node.table}</code></Row>}
          {node.index && <Row label="Index"><code>{node.index}</code></Row>}
          {access && (
            <>
              <Row label="Access type"><code>{access.access_type}</code></Row>
              <Row label="Possible indexes">{access.possible_keys.length ? access.possible_keys.join(', ') : <span className="muted">none</span>}</Row>
              {access.used_key_parts.length > 0 && <Row label="Indexed columns used">{access.used_key_parts.join(', ')}</Row>}
              {access.attached_condition && <Row label="Filter condition"><code>{access.attached_condition}</code></Row>}
              {access.est_filtered_pct != null && <Row label="Rows expected to pass">{access.est_filtered_pct}%</Row>}
              {access.covering_index && <Row label="Covering index">Yes, rows are not read from the table.</Row>}
            </>
          )}
          <Row label="Estimated (optimizer)">
            cost {num(node.est_cost, 2)} <span className="muted">(units, not time)</span> · rows {num(node.est_rows)}
          </Row>
          <Row label="Actual (measured)">
            {measured ? (
              <>
                {num(node.actual_ms, 3)} ms until last row · first row after {num(node.actual_first_row_ms, 3)} ms ·
                {' '}{num(node.actual_rows, 2)} rows per loop · {num(node.loops)} loop{node.loops === 1 ? '' : 's'}
                {' '}(<strong>{num(Math.round(node.actual_rows * (node.loops || 1)))} rows in total</strong>)
              </>
            ) : node.never_executed ? (
              'This step never ran.'
            ) : (
              <span className="muted">Not measured. Run EXPLAIN ANALYZE to see actual time and rows.</span>
            )}
          </Row>
          <Row label="Position">
            {parent ? <>Feeds into <code>{parent.operation}</code></> : 'Top of the plan (final result)'}
            {children.length > 0 && <p className="small">Takes input from {children.length} step{children.length > 1 ? 's' : ''}.</p>}
          </Row>
        </tbody>
      </table>

      {node.flags.some((f) => FLAG_INFO[f]) && (
        <div className="inspector-flags">
          <h3 className="sub-title">Why this node is highlighted</h3>
          <ul className="plain-list">
            {node.flags.filter((f) => FLAG_INFO[f]).map((f) => (
              <li key={f}><strong>{FLAG_INFO[f].label}:</strong> {FLAG_INFO[f].why}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
