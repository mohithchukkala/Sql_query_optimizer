import QueryStructure from './QueryStructure.jsx';
import { VERDICT, formatMs } from '../utils/benchmarkChart.js';
import { KIND_LABEL, SOURCE_HELP, SOURCE_LABEL, describeBenchmark, indexLabel, timeText } from '../utils/history.js';

const STATUS_TONE = { APPROVED: 'badge-ok', APPLIED: 'badge-ok', REJECTED: 'badge-error', PROPOSED: '' };
const EQUIV = {
  VERIFIED: ['badge-ok', 'Same results verified'],
  MISMATCH: ['badge-error', 'Different results'],
  NOT_CHECKED: ['badge-warn', 'Equivalence not checked'],
};

const PAGES = [
  ['/editor', 'Open in SQL Editor'],
  ['/analysis', 'Open in Query Analysis'],
  ['/plan', 'Open in Execution Plan'],
  ['/recommendations', 'Open in Recommendations'],
];

/** One saved query: what was stored, its recommendations, and every benchmark result, exactly as measured. */
export default function HistoryDetail({ detail, onReopen, onClose }) {
  const { item, parsed, optimizations } = detail;
  const index = indexLabel(item);
  return (
    <div className="card" aria-label={`Saved query ${item.query_id}`}>
      <div className="card-title detail-head">
        Saved query #{item.query_id}
        <button className="link-btn" onClick={onClose} style={{ marginLeft: 'auto' }}>Close</button>
      </div>
      <pre className="sql-snippet">{item.query_text}</pre>

      <div className="badge-row">
        <span className="badge">database: {item.database_name}</span>
        {item.query_kind && <span className="badge">{KIND_LABEL[item.query_kind] ?? item.query_kind} query</span>}
        <span className={`badge ${index.tone}`}>{index.text}</span>
        <span className="badge">last analyzed {item.analyzed_at}</span>
      </div>

      <div className="metric-grid">
        <div className="metric-card">
          <span className="metric-value">{item.actual_time_ms == null ? '—' : item.actual_time_source === 'TIMEOUT' ? timeText(item.actual_time_ms, 'TIMEOUT') : <>{formatMs(item.actual_time_ms)} <small>ms</small></>}</span>
          <span className="metric-label">Measured time</span>
          <span className="metric-note">
            {item.actual_time_source
              ? `${SOURCE_LABEL[item.actual_time_source]}, ${item.executed_at}. ${SOURCE_HELP[item.actual_time_source]}`
              : 'Never run or benchmarked, so no time is saved.'}
          </span>
        </div>
        <div className="metric-card">
          <span className="metric-value">{item.actual_rows == null ? '—' : item.actual_rows.toLocaleString()}</span>
          <span className="metric-label">Rows returned (measured)</span>
        </div>
        <div className="metric-card metric-muted">
          <span className="metric-value">{item.est_rows == null ? '—' : item.est_rows.toLocaleString()}</span>
          <span className="metric-label">Estimated rows examined</span>
          <span className="metric-note">The optimizer's guess from the last plan, not a measurement.</span>
        </div>
        <div className="metric-card metric-muted">
          <span className="metric-value">{item.est_cost == null ? '—' : item.est_cost.toLocaleString()}</span>
          <span className="metric-label">Estimated cost</span>
          <span className="metric-note">Optimizer units, not seconds.</span>
        </div>
      </div>

      <div className="btn-row">
        {PAGES.map(([path, label]) => (
          <button key={path} className="btn" onClick={() => onReopen({ path, sql: item.query_text, database: item.database_name })}>{label}</button>
        ))}
      </div>
      <p className="muted small">Reopening only puts this query into that page. Nothing runs until you press its own button.</p>

      {parsed && (
        <>
          <h3 className="sub-title">Structure found in the query</h3>
          <QueryStructure parsed={parsed} />
        </>
      )}

      <h3 className="sub-title">Recommendations and benchmarks</h3>
      {optimizations.length === 0 ? (
        <p className="muted">No recommendations were saved for this query. Open it in Recommendations to analyze it.</p>
      ) : optimizations.map((o) => {
        const [equivTone, equivLabel] = EQUIV[o.equivalence] ?? ['', o.equivalence];
        return (
          <div key={o.optimization_id} className="rec-card">
            <div className="rec-title">{o.title}</div>
            <div className="badge-row">
              <span className="badge">{o.kind === 'INDEX' ? 'Index' : 'Rewrite'}</span>
              <span className={`badge ${STATUS_TONE[o.status] ?? ''}`}>{o.status.charAt(0) + o.status.slice(1).toLowerCase()}</span>
              {o.kind === 'REWRITE' && <span className={`badge ${equivTone}`}>{equivLabel}</span>}
            </div>
            <p>{o.explanation}</p>
            {o.suggested_sql && <pre className="sql-snippet rec-sql">{o.suggested_sql}</pre>}
            {o.benchmarks.length === 0 ? (
              <p className="muted small">{o.kind === 'REWRITE' ? 'Not benchmarked yet.' : 'Not simulated yet. Approved index recommendations can be tried in the Index Impact Simulator.'}</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Measured</th><th>Runs</th><th>{o.kind === 'INDEX' ? 'Before index' : 'Original'}</th><th>{o.kind === 'INDEX' ? 'After index' : 'Rewrite'}</th><th>Result</th><th>Verdict</th></tr></thead>
                  <tbody>
                    {o.benchmarks.map((b) => (
                      <tr key={b.id}>
                        <td>{b.measured_at}</td><td>{b.runs}</td>
                        <td>{formatMs(b.original_mean_ms)} ms</td><td>{formatMs(b.optimized_mean_ms)} ms</td>
                        <td>{describeBenchmark(b)}</td>
                        <td>{b.verdict ? <span className={`badge ${VERDICT[b.verdict]?.tone ?? ''}`}>{VERDICT[b.verdict]?.label ?? b.verdict}</span> : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {o.benchmarks.length > 0 && (
              <button className="btn" onClick={() => onReopen(o.kind === 'INDEX'
                ? { path: '/index-simulator', simulationId: o.optimization_id }
                : { path: '/performance', optimizationId: o.optimization_id })}>
                {o.kind === 'INDEX' ? 'Open this simulation' : 'Open this benchmark'}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
