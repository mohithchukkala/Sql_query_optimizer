import { VERDICT } from '../utils/benchmarkChart.js';
import { KIND_LABEL, SOURCE_HELP, SOURCE_LABEL, timeText } from '../utils/history.js';
import { overThreshold } from '../utils/slowQueries.js';

const STATUS_TONE = { APPROVED: 'badge-ok', APPLIED: 'badge-ok', REJECTED: 'badge-error', PROPOSED: '' };
const EQUIV = { VERIFIED: ['badge-ok', 'Same results verified'], MISMATCH: ['badge-error', 'Different results'], NOT_CHECKED: ['badge-warn', 'Equivalence not checked'] };

const PAGES = [['/editor', 'Open in SQL Editor'], ['/analysis', 'Open in Query Analysis'], ['/recommendations', 'Open in Recommendations']];

function Fresh({ analysis }) {
  const { plan, index, rewrites } = analysis;
  return (
    <div className="card" aria-label="Fresh analysis">
      <div className="card-title">Fresh analysis of this query</div>
      {analysis.planError ? <div className="alert alert-error" role="alert">Execution plan: {analysis.planError}</div> : plan && (
        <>
          <h3 className="sub-title">Execution plan (estimated; the query was not run)</h3>
          <div className="badge-row">
            <span className={`badge ${plan.summary.full_table_scans.length ? 'badge-warn' : 'badge-ok'}`}>
              {plan.summary.full_table_scans.length ? `Full table scan on ${plan.summary.full_table_scans.join(', ')}` : 'No full table scan'}
            </span>
            <span className="badge">{plan.summary.indexes_used.length ? `Indexes used: ${plan.summary.indexes_used.join(', ')}` : 'No index used'}</span>
            {plan.estimated.rows_examined != null && <span className="badge">about {plan.estimated.rows_examined.toLocaleString()} rows examined (estimate)</span>}
            {plan.summary.uses_filesort && <span className="badge badge-warn">sorts the rows</span>}
          </div>
        </>
      )}

      <h3 className="sub-title">Index recommendations</h3>
      {analysis.indexError ? <div className="alert alert-error" role="alert">Index recommendations: {analysis.indexError}</div>
        : index.recommendations.length === 0 ? <p className="muted">No index recommendation for this query.{index.notes[0] ? ` ${index.notes[0]}` : ''}</p>
          : index.recommendations.map((r) => (
            <div key={r.index_name} className="rec-card">
              <div className="rec-title">{r.index_name} on {r.table} ({r.columns.map((c) => c.name).join(', ')})</div>
              <div className="badge-row"><span className="badge">{r.benefit.level} expected benefit</span><span className="badge">{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</span></div>
              <p>{r.explanation}</p>
              <pre className="sql-snippet rec-sql">{r.create_sql}</pre>
            </div>
          ))}

      <h3 className="sub-title">Rewrite suggestions</h3>
      {analysis.rewriteError ? <div className="alert alert-error" role="alert">Rewrite suggestions: {analysis.rewriteError}</div>
        : rewrites.suggestions.length === 0 ? <p className="muted">No rewrite or advice for this query.</p>
          : rewrites.suggestions.map((s, i) => (
            <div key={s.id ?? `${s.rule_code}-${i}`} className="rec-card">
              <div className="rec-title">{s.title}</div>
              <div className="badge-row">
                <span className="badge">{s.kind === 'rewrite' ? 'Rewrite' : 'Advice'}</span>
                {s.plan_comparison && <span className="badge">{s.plan_comparison.verdict.replace(/_/g, ' ')}</span>}
              </div>
              <p>{s.explanation}</p>
              {s.plan_comparison && <p className="muted small">{s.plan_comparison.note}</p>}
            </div>
          ))}
      <p className="muted small">
        Nothing was applied. To approve a recommendation, verify a rewrite, or benchmark one, open the query in Recommendations.
      </p>
    </div>
  );
}

/** One slow query: its time and source, possible causes with their evidence, saved recommendations, and the ways to look again. */
export default function SlowQueryDetail({ item, thresholdMs, connected, busy, analysis, onAnalyze, onRemeasure, onReopen, onClose }) {
  const benchmarked = item.optimizations.find((o) => o.latest_verdict);
  return (
    <>
      <div className="card" aria-label={`Slow query ${item.query_id}`}>
        <div className="card-title detail-head">
          Slow query #{item.query_id}
          <button className="link-btn" onClick={onClose} style={{ marginLeft: 'auto' }}>Close</button>
        </div>
        <pre className="sql-snippet">{item.query_text}</pre>
        <div className="badge-row">
          <span className="badge">database: {item.database_name}</span>
          {item.query_kind && <span className="badge">{KIND_LABEL[item.query_kind] ?? item.query_kind} query</span>}
          <span className="badge badge-warn">{timeText(item.actual_time_ms, item.actual_time_source)}</span>
          <span className="badge">{overThreshold(item)} the {thresholdMs.toLocaleString()} ms threshold</span>
        </div>
        <p className="muted small">
          {SOURCE_LABEL[item.actual_time_source] ?? 'measured'}{item.executed_at ? `, ${item.executed_at}` : ''}. {SOURCE_HELP[item.actual_time_source] ?? ''}
        </p>

        <h3 className="sub-title">Possible causes</h3>
        {item.causes.length === 0 ? (
          <p className="muted">
            {item.needs_plan
              ? 'No execution plan was ever saved for this query, so plan-based causes cannot be listed. Use Analyze again.'
              : 'Nothing in the saved plan or the query text points to a likely cause. Use Analyze again for a fresh plan.'}
          </p>
        ) : (
          <ul className="finding-list">
            {item.causes.map((c) => (
              <li key={c.code} className="finding">
                <strong>{c.title}</strong>
                <div className="small">{c.evidence}</div>
                <div className="muted small">{c.hint}</div>
              </li>
            ))}
          </ul>
        )}
        {item.causes.length > 0 && item.needs_plan && (
          <p className="muted small">No execution plan was saved, so only causes found in the query text are shown. Use Analyze again for plan-based causes.</p>
        )}
        <p className="muted small">These are possibilities from the saved plan and query text, not a diagnosis of the run itself.</p>

        <h3 className="sub-title">Saved recommendations</h3>
        {item.optimizations.length === 0 ? (
          <p className="muted">No recommendations are saved for this query yet. Use Analyze again to generate them.</p>
        ) : item.optimizations.map((o) => {
          const [tone, label] = EQUIV[o.equivalence] ?? ['', o.equivalence];
          return (
            <div key={o.optimization_id} className="rec-card">
              <div className="rec-title">{o.title}</div>
              <div className="badge-row">
                <span className="badge">{o.kind === 'INDEX' ? 'Index' : 'Rewrite'}</span>
                <span className={`badge ${STATUS_TONE[o.status] ?? ''}`}>{o.status.charAt(0) + o.status.slice(1).toLowerCase()}</span>
                {o.kind === 'REWRITE' && <span className={`badge ${tone}`}>{label}</span>}
                {o.latest_verdict && <span className={`badge ${VERDICT[o.latest_verdict]?.tone ?? ''}`}>Benchmark: {VERDICT[o.latest_verdict]?.label ?? o.latest_verdict}</span>}
              </div>
            </div>
          );
        })}

        <div className="btn-row">
          <button className="btn btn-primary" onClick={onAnalyze} disabled={!connected || busy}
            title={connected ? 'Reads the current plan and recommendations. The query is not run.' : 'Connect to the database first'}>
            {busy === 'analyze' ? 'Analyzing…' : 'Analyze again'}
          </button>
          <button className="btn" onClick={onRemeasure} disabled={!connected || busy}
            title={connected ? 'Runs the query once, read-only, under the usual limits' : 'Connect to the database first'}>
            {busy === 'remeasure' ? 'Measuring…' : 'Re-measure'}
          </button>
          {PAGES.map(([path, label]) => (
            <button key={path} className="btn" onClick={() => onReopen({ path, sql: item.query_text, database: item.database_name })}>{label}</button>
          ))}
          {benchmarked && (
            benchmarked.kind === 'INDEX'
              ? <button className="btn" onClick={() => onReopen({ path: '/index-simulator', simulationId: benchmarked.optimization_id })}>Open its index simulation</button>
              : <button className="btn" onClick={() => onReopen({ path: '/performance', optimizationId: benchmarked.optimization_id })}>Open its benchmark</button>
          )}
        </div>
        {!connected && <p className="muted small">Analyze again and Re-measure need a database connection. Everything above comes from saved data and works without one.</p>}
        <p className="muted small">Analyze again only reads the plan; it does not run the query. Re-measure runs it once after you confirm (the last time saved was {timeText(item.actual_time_ms, item.actual_time_source)}).</p>
      </div>
      {analysis && analysis.queryId === item.query_id && <Fresh analysis={analysis} />}
    </>
  );
}
