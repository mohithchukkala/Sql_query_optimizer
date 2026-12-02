import { SERIES_INDEX } from '../utils/benchmarkChart.js';
import { describePlanChange } from '../utils/simulator.js';

const num = (v) => (v == null ? '—' : Math.round(Number(v)).toLocaleString());

function Side({ title, color, side }) {
  return (
    <div className="plan-side">
      <h3 className="sub-title"><span className="legend-key" style={{ background: color }} aria-hidden="true" />{title}</h3>
      <ul className="plain-list small">
        <li>Access: {side.access.length ? side.access.map((a) => `${a.table}: ${a.access_type}${a.key ? ` (${a.key})` : ''}`).join('; ') : 'not available'}</li>
        <li>Full table scans: {side.full_table_scans.length ? side.full_table_scans.join(', ') : 'none'}</li>
        <li>Rows read (EXPLAIN ANALYZE): {num(side.actual_rows_read)}</li>
        <li>Rows estimated by the optimizer: {num(side.est_rows_examined)}</li>
      </ul>
    </div>
  );
}

/** How the execution plan of the query changed once the index existed. */
export default function SimulatorPlanCompare({ result }) {
  const change = describePlanChange(result);
  return (
    <div>
      <p><span className={`badge ${change.tone}`}>Plan</span> {change.text}</p>
      <div className="sql-compare">
        <Side title={SERIES_INDEX.original.label} color={SERIES_INDEX.original.color} side={result.original} />
        <Side title={SERIES_INDEX.optimized.label} color={SERIES_INDEX.optimized.color} side={result.optimized} />
      </div>
    </div>
  );
}
