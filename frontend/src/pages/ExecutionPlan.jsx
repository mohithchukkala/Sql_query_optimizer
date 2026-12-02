import { useState } from 'react';
import { Link } from 'react-router-dom';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import PlanGraph from '../components/PlanGraph.jsx';
import PlanInspector from '../components/PlanInspector.jsx';
import PlanLegend from '../components/PlanLegend.jsx';
import { useConnection } from '../hooks/useConnection.js';
import { usePersistentState } from '../hooks/usePersistentState.js';
import { usePlanRunner } from '../hooks/usePlanRunner.js';

export default function ExecutionPlan() {
  const [sqlText, setSqlText] = usePersistentState('querylens_sql', '');
  const { conn, databases, database, setDatabase, dropConnection } = useConnection();
  const run = usePlanRunner({ sql: sqlText, database, onUnauthorized: dropConnection });
  const [selectedId, setSelectedId] = useState(null);

  const { plan } = run;
  const analyzed = plan?.mode === 'analyze';
  const selected = plan && selectedId != null ? plan.tree.find((n) => String(n.id) === String(selectedId)) : null;
  const stale = plan && run.planSql != null && run.planSql.trim() !== sqlText.trim();

  const explain = () => { setSelectedId(null); run.runExplain(); };
  const analyze = () => { setSelectedId(null); run.runAnalyze(false); };

  return (
    <>
      <div className="page-header">
        <h1>Execution Plan Visualization</h1>
        <p>The plan MySQL chose for your query, drawn as a diagram. Every node and number comes from the real EXPLAIN output.</p>
      </div>

      {!conn && <div className="alert alert-warn">Not connected. <Link to="/connection">Connect to a database</Link> first.</div>}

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
          rows={4}
          value={sqlText}
          onChange={(e) => setSqlText(e.target.value)}
          placeholder="SELECT * FROM employees WHERE department_id = 10"
          spellCheck={false}
          aria-label="SQL query to visualize"
        />
        <div className="btn-row editor-actions">
          <button className="btn btn-primary" onClick={explain} disabled={!!run.busy || !conn || !sqlText.trim()}
            title="Runs EXPLAIN. The query itself is not executed.">
            {run.busy === 'explain' ? 'Explaining…' : 'Show plan'}
          </button>
          <button className="btn" onClick={analyze} disabled={!!run.busy || !conn || !sqlText.trim()}
            title="Runs the query to add measured time and rows to each node (read-only, time-limited).">
            {run.busy === 'analyze' ? 'Analyzing…' : 'Show plan with EXPLAIN ANALYZE'}
          </button>
        </div>
        <p className="muted small">
          <strong>Show plan</strong> draws the optimizer's estimates without running the query.
          <strong> EXPLAIN ANALYZE</strong> runs it and adds measured time and rows.
        </p>
      </div>

      {run.error && <div className="alert alert-error" role="alert">{run.error}</div>}

      {!plan && !run.busy && (
        <div className="card empty-state">
          <h2>No plan to show yet</h2>
          <p className="muted">Enter a SELECT query above and click <strong>Show plan</strong>. Nothing is drawn until MySQL returns a real plan.</p>
        </div>
      )}

      {plan && (
        <>
          {stale && (
            <div className="alert alert-warn">The diagram is for an earlier query. Click a button above to refresh it for the current SQL.</div>
          )}
          <div className="card">
            <div className="card-title">
              Plan diagram{' '}
              {analyzed
                ? <span className="badge badge-ok">Measured: the query was run</span>
                : <span className="badge badge-warn">Estimate only: the query was not run</span>}
            </div>
            {plan.tree.length === 0 ? (
              <p className="muted">MySQL returned no operator tree for this query. {plan.notes[0]}</p>
            ) : (
              <div className="plan-layout">
                <PlanGraph planNodes={plan.tree} analyzed={analyzed} selectedId={selectedId} onSelect={setSelectedId} />
                <PlanInspector node={selected} tables={plan.tables} nodes={plan.tree} analyzed={analyzed} />
              </div>
            )}
            <p className="muted small">
              {plan.tree.length} operation{plan.tree.length === 1 ? '' : 's'} · estimated cost {plan.estimated.query_cost ?? '—'} (optimizer units, not time)
              {analyzed && plan.actual?.time_ms != null ? ` · measured time ${plan.actual.time_ms} ms` : ''}
            </p>
          </div>
          <PlanLegend />
        </>
      )}

      {run.confirmGate && (
        <ConfirmDialog
          title="Run this query to measure it?"
          confirmLabel="Run EXPLAIN ANALYZE"
          busy={run.busy === 'analyze'}
          onCancel={run.cancelConfirm}
          onConfirm={() => run.runAnalyze(true)}
        >
          <p>{run.confirmGate.detail}</p>
          <p className="muted small">It runs read-only and stops at the server time limit, but it can still use noticeable CPU and I/O on the database.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
