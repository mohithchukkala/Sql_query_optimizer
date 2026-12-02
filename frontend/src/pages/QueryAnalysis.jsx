import { Link } from 'react-router-dom';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import PlanTreeList from '../components/PlanTreeList.jsx';
import { useConnection } from '../hooks/useConnection.js';
import { usePersistentState } from '../hooks/usePersistentState.js';
import { usePlanRunner } from '../hooks/usePlanRunner.js';

const SEV_BADGE = { high: 'badge-error', medium: 'badge-warn', low: 'badge-warn', ok: 'badge-ok' };
const SEV_LABEL = { high: 'High', medium: 'Medium', low: 'Low', ok: 'Good' };
const n = (v, d = 0) => (v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d }));

function Metric({ label, value, unit, note, muted }) {
  return (
    <div className={`metric-card${muted ? ' metric-muted' : ''}`} title={note}>
      <span className="metric-value">{value}{unit && value !== '—' ? <small> {unit}</small> : null}</span>
      <span className="metric-label">{label}</span>
      <span className="metric-note">{note}</span>
    </div>
  );
}

export default function QueryAnalysis() {
  const [sqlText, setSqlText] = usePersistentState('querylens_sql', '');
  const { conn, databases, database, setDatabase, dropConnection } = useConnection();
  const run = usePlanRunner({ sql: sqlText, database, onUnauthorized: dropConnection });
  const { plan, busy, error, confirmGate, runAnalyze } = run;
  const onExplain = run.runExplain;

  const analyzed = plan?.mode === 'analyze';
  const s = plan?.summary;

  return (
    <>
      <div className="page-header">
        <h1>Query Analysis</h1>
        <p>See how MySQL plans to run a query: which indexes it uses, how many rows it expects to read, and what looks inefficient.</p>
      </div>

      {!conn && (
        <div className="alert alert-warn">Not connected. <Link to="/connection">Connect to a database</Link> first.</div>
      )}

      <div className="card">
        <div className="editor-toolbar">
          <label className="inline-field">Database
            <select value={database} onChange={(e) => setDatabase(e.target.value)} disabled={!conn}>
              {databases.length === 0 && <option value="">—</option>}
              {databases.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <Link to="/editor" className="small">Edit in the SQL editor</Link>
        </div>
        <textarea
          className="sql-textarea"
          rows={5}
          value={sqlText}
          onChange={(e) => setSqlText(e.target.value)}
          placeholder="SELECT * FROM employees WHERE department_id = 10"
          spellCheck={false}
          aria-label="SQL query to analyze"
        />
        <div className="btn-row editor-actions">
          <button className="btn btn-primary" onClick={onExplain} disabled={!!busy || !conn || !sqlText.trim()}
            title="Runs EXPLAIN. The query itself is not executed.">
            {busy === 'explain' ? 'Explaining…' : 'Explain plan'}
          </button>
          <button className="btn" onClick={() => runAnalyze(false)} disabled={!!busy || !conn || !sqlText.trim()}
            title="Runs the query to measure real time and rows (read-only, with the time limit).">
            {busy === 'analyze' ? 'Analyzing…' : 'Run EXPLAIN ANALYZE'}
          </button>
        </div>
        <p className="muted small">
          <strong>Explain plan</strong> only asks MySQL for its plan. <strong>EXPLAIN ANALYZE</strong> actually runs the query to
          measure real time and rows. It is read-only and time-limited, and expensive queries ask for confirmation first.
        </p>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}

      {plan && (
        <>
          <div className="card">
            <div className="card-title">
              Result{' '}
              {analyzed
                ? <span className="badge badge-ok">Measured: the query was run</span>
                : <span className="badge badge-warn">Estimate only: the query was not run</span>}
            </div>

            <div className="metric-grid">
              <Metric label="Estimated cost" value={n(plan.estimated.query_cost, 1)} unit="units" note="Optimizer's relative score. Not seconds." />
              <Metric label="Estimated rows examined" value={n(plan.estimated.rows_examined)} note="Optimizer's guess." />
              <Metric label="Actual time" value={analyzed ? n(plan.actual.time_ms, 2) : '—'} unit="ms" muted={!analyzed}
                note={analyzed ? 'Measured by MySQL for one run.' : 'Not measured. Run EXPLAIN ANALYZE.'} />
              <Metric label="Actual rows read" value={analyzed ? n(plan.actual.rows_read_from_tables) : '—'} muted={!analyzed}
                note={analyzed ? `Measured. Rows returned: ${n(plan.actual.rows_returned)}.` : 'Not measured. Run EXPLAIN ANALYZE.'} />
            </div>

            <div className="badge-row">
              <span className={`badge ${s.uses_index ? 'badge-ok' : 'badge-error'}`}>{s.uses_index ? `Index used: ${s.indexes_used.join(', ')}` : 'No index used'}</span>
              {s.full_table_scans.length > 0 && <span className="badge badge-error">Full table scan: {s.full_table_scans.join(', ')}</span>}
              {s.full_index_scans.length > 0 && <span className="badge badge-warn">Full index scan: {s.full_index_scans.join(', ')}</span>}
              {s.uses_filesort && <span className="badge badge-warn">Filesort</span>}
              {s.uses_temporary_table && <span className="badge badge-warn">Temporary table</span>}
              {s.uses_join_buffer && <span className="badge badge-warn">Join buffer</span>}
              {s.join_count > 0 && <span className="badge">{s.join_count} join{s.join_count > 1 ? 's' : ''}</span>}
            </div>
            {plan.notes.map((t) => <p key={t} className="muted small">{t}</p>)}
          </div>

          <div className="card">
            <div className="card-title">Explanation in plain English</div>
            {plan.explanation.length === 0 && <p className="muted">MySQL did not need to read any table.</p>}
            <ol className="explain-steps">
              {plan.explanation.map((st) => <li key={st.step}>{st.text}</li>)}
            </ol>
          </div>

          <div className="card">
            <div className="card-title">
              Possible problems and good signs{' '}
              <Link to="/recommendations" className="small card-link">Get index recommendations →</Link>
            </div>
            {plan.findings.length === 0 && <p className="muted">No issues detected.</p>}
            <ul className="finding-list">
              {plan.findings.map((f, i) => (
                <li key={`${f.code}-${i}`} className={`finding finding-${f.severity}`}>
                  <span className={`badge ${SEV_BADGE[f.severity]}`}>{SEV_LABEL[f.severity]}</span>
                  <div><strong>{f.title}</strong><p>{f.detail}</p></div>
                </li>
              ))}
            </ul>
          </div>

          <div className="card">
            <div className="card-title">Table access (join order)</div>
            {plan.tables.length === 0 ? <p className="muted">No tables accessed.</p> : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>#</th><th>Table</th><th>Access type</th><th>Index used</th><th>Possible indexes</th><th>Est. rows / scan</th><th>Repeats</th><th>Filtered</th></tr>
                  </thead>
                  <tbody>
                    {plan.tables.map((t) => (
                      <tr key={t.position} className={t.access_type === 'ALL' && !t.derived ? 'row-bad' : ''}>
                        <td>{t.position}</td>
                        <td><code>{t.table}</code></td>
                        <td><span className={`badge ${t.access_type === 'ALL' ? 'badge-error' : t.access_type === 'index' ? 'badge-warn' : 'badge-ok'}`}>{t.access_type}</span></td>
                        <td>{t.key ? <code>{t.key}</code> : <span className="muted">none</span>}{t.covering_index && <span className="badge badge-ok">covering</span>}</td>
                        <td>{t.possible_keys.length ? t.possible_keys.join(', ') : <span className="muted">none</span>}</td>
                        <td>{n(t.est_rows_examined_per_scan)}</td>
                        <td>{n(t.est_loops)}×</td>
                        <td>{t.est_filtered_pct == null ? '—' : `${t.est_filtered_pct}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted small">
              Access types: <code>ALL</code> full table scan · <code>index</code> full index scan · <code>range</code> index range ·
              {' '}<code>ref</code> index lookup · <code>eq_ref</code> one row per lookup · <code>const</code> single row.
            </p>
          </div>

          <div className="card">
            <div className="card-title">Plan tree</div>
            <PlanTreeList nodes={plan.tree} analyzed={analyzed} />
            <details className="raw-plan">
              <summary>Raw MySQL output</summary>
              <pre className="sql-snippet">{plan.tree_text}</pre>
              <pre className="sql-snippet">{JSON.stringify(plan.plan_json, null, 2)}</pre>
            </details>
          </div>
        </>
      )}

      {confirmGate && (
        <ConfirmDialog
          title="Run this query to measure it?"
          confirmLabel="Run EXPLAIN ANALYZE"
          busy={busy === 'analyze'}
          onCancel={run.cancelConfirm}
          onConfirm={() => runAnalyze(true)}
        >
          <p>{confirmGate.detail}</p>
          <p className="muted small">
            It runs read-only and stops at the server time limit, but it can still use noticeable CPU and I/O on the database.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
