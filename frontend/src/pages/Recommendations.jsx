import { useState } from 'react';
import { Link } from 'react-router-dom';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import RecommendationCard from '../components/RecommendationCard.jsx';
import RewriteCard from '../components/RewriteCard.jsx';
import { useConnection } from '../hooks/useConnection.js';
import { usePersistentState } from '../hooks/usePersistentState.js';
import {
  getIndexRecommendations, getRewriteSuggestions, setRecommendationDecision, verifyRewrite,
} from '../services/api.js';

export default function Recommendations() {
  const [sqlText, setSqlText] = usePersistentState('querylens_sql', '');
  const { conn, databases, database, setDatabase, dropConnection } = useConnection();
  // {sql, indexes, rewrites, indexError, rewriteError}
  const [saved, setSaved] = usePersistentState('querylens_recs2', null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [approving, setApproving] = useState(null); // {kind: 'index'|'rewrite', item}
  const [verifying, setVerifying] = useState(null);

  const indexes = saved?.indexes ?? null;
  const rewrites = saved?.rewrites ?? null;
  const stale = saved && saved.sql.trim() !== sqlText.trim();

  async function onAnalyze() {
    setBusy('analyze'); setError(''); setSaved(null);
    const [rw, ix] = await Promise.allSettled([
      getRewriteSuggestions(sqlText, database),
      getIndexRecommendations(sqlText, database),
    ]);
    const unauthorized = [rw, ix].some((r) => r.status === 'rejected' && r.reason?.status === 401);
    if (unauthorized) dropConnection();
    setSaved({
      sql: sqlText,
      rewrites: rw.status === 'fulfilled' ? rw.value : null,
      indexes: ix.status === 'fulfilled' ? ix.value : null,
      rewriteError: rw.status === 'rejected' ? rw.reason.message : '',
      indexError: ix.status === 'rejected' ? ix.reason.message : '',
    });
    setBusy('');
  }

  async function decide(kind, item, decision) {
    setBusy('decision'); setError('');
    try {
      const res = await setRecommendationDecision(item.id, decision);
      setSaved((cur) => {
        if (kind === 'index') {
          return { ...cur, indexes: { ...cur.indexes, recommendations: cur.indexes.recommendations.map((r) => (r.id === item.id ? { ...r, status: res.status } : r)) } };
        }
        return { ...cur, rewrites: { ...cur.rewrites, suggestions: cur.rewrites.suggestions.map((s) => (s.id === item.id ? { ...s, status: res.status } : s)) } };
      });
    } catch (e) { setError(e.message); } finally { setBusy(''); setApproving(null); }
  }

  async function runVerify(s) {
    setBusy('verify'); setError('');
    try {
      const eq = await verifyRewrite(s.id, true);
      setSaved((cur) => ({
        ...cur,
        rewrites: { ...cur.rewrites, suggestions: cur.rewrites.suggestions.map((x) => (x.id === s.id ? { ...x, equivalence: eq } : x)) },
      }));
    } catch (e) {
      if (e.status === 401) dropConnection();
      setError(e.message);
    } finally { setBusy(''); setVerifying(null); }
  }

  const rewriteItems = rewrites ? rewrites.suggestions.filter((s) => s.kind === 'rewrite') : [];
  const adviceItems = rewrites ? rewrites.suggestions.filter((s) => s.kind === 'advice') : [];

  return (
    <>
      <div className="page-header">
        <h1>Optimization Recommendations</h1>
        <p>Rule-based suggestions for a SELECT query: safer ways to write it, warnings, and index recommendations. Nothing is changed or run automatically.</p>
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
          placeholder="SELECT * FROM employees WHERE YEAR(joining_date) = 2025"
          spellCheck={false}
          aria-label="SQL query to optimize"
        />
        <div className="btn-row editor-actions">
          <button className="btn btn-primary" onClick={onAnalyze} disabled={!!busy || !conn || !sqlText.trim()}
            title="Looks for rewrites, warnings and index opportunities. Suggested queries are checked with EXPLAIN only, not run.">
            {busy === 'analyze' ? 'Analyzing…' : 'Analyze query'}
          </button>
        </div>
        <p className="muted small">
          Suggested rewrites are validated with <code>EXPLAIN</code>, which does not run them. Index analysis runs read-only <code>COUNT</code> queries
          on your tables (one scan each, with the time limit).
        </p>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {saved && stale && <div className="alert alert-warn">These results are for an earlier query. Click <strong>Analyze query</strong> to refresh them.</div>}

      {saved && (
        <>
          <h2 className="section-title">SQL rewrites and advice</h2>
          {saved.rewriteError && <div className="alert alert-error" role="alert">{saved.rewriteError}</div>}
          {rewrites && (
            <>
              <div className="card">
                <div className="metrics">
                  <div className="metric"><span className="metric-value">{rewriteItems.length}</span><span className="metric-label">rewrite suggestion{rewriteItems.length === 1 ? '' : 's'}</span></div>
                  <div className="metric"><span className="metric-value">{adviceItems.length}</span><span className="metric-label">warning{adviceItems.length === 1 ? '' : 's'}</span></div>
                  <div className="metric"><span className="metric-value">{rewrites.discarded.length}</span><span className="metric-label">rewrite{rewrites.discarded.length === 1 ? '' : 's'} discarded</span></div>
                </div>
                {rewrites.notes.map((n) => <p key={n} className="muted small">{n}</p>)}
                {rewrites.discarded.length > 0 && (
                  <details className="raw-plan">
                    <summary>Rewrites that were generated but not shown</summary>
                    <ul className="plain-list">
                      {rewrites.discarded.map((d, i) => <li key={i}><strong>{d.rule_code}:</strong> {d.reason}</li>)}
                    </ul>
                    <p className="muted small">QueryLens only shows a rewrite after MySQL accepts it, so none of these reached you.</p>
                  </details>
                )}
              </div>
              {rewrites.suggestions.length === 0 && (
                <div className="card empty-state">
                  <h2>No rewrite or warning applies</h2>
                  <p className="muted">That is a valid result: none of the rules found anything to change in this query.</p>
                </div>
              )}
              {rewrites.suggestions.map((s, i) => (
                <RewriteCard
                  key={s.id ?? `${s.rule_code}-${i}`}
                  s={s}
                  busy={!!busy && busy !== 'analyze'}
                  onVerify={setVerifying}
                  onApprove={(x) => setApproving({ kind: 'rewrite', item: x })}
                  onReject={(x) => decide('rewrite', x, 'REJECTED')}
                  onReset={(x) => decide('rewrite', x, 'PROPOSED')}
                />
              ))}
            </>
          )}

          <h2 className="section-title">Index recommendations</h2>
          {saved.indexError && <div className="alert alert-error" role="alert">{saved.indexError}</div>}
          {indexes && (
            <>
              <div className="card">
                <div className="metrics">
                  <div className="metric"><span className="metric-value">{indexes.recommendations.length}</span><span className="metric-label">index recommendation{indexes.recommendations.length === 1 ? '' : 's'}</span></div>
                  <div className="metric"><span className="metric-value">{indexes.skipped.length}</span><span className="metric-label">candidate{indexes.skipped.length === 1 ? '' : 's'} not recommended</span></div>
                  <div className="metric"><span className="metric-value">{indexes.database}</span><span className="metric-label">database</span></div>
                </div>
                <p className="muted small">{indexes.stats_note}{indexes.plan_used ? ' The current execution plan was also used.' : ''}</p>
                {indexes.notes.map((n) => <p key={n} className="muted small">{n}</p>)}
              </div>

              {indexes.recommendations.length === 0 && (
                <div className="card empty-state">
                  <h2>No index is recommended for this query</h2>
                  <p className="muted">That is a valid result: see below why each candidate was left out.</p>
                </div>
              )}

              {indexes.recommendations.map((rec) => (
                <RecommendationCard
                  key={rec.id ?? rec.index_name}
                  rec={rec}
                  busy={!!busy && busy !== 'analyze'}
                  onApprove={(x) => setApproving({ kind: 'index', item: x })}
                  onReject={(x) => decide('index', x, 'REJECTED')}
                  onReset={(x) => decide('index', x, 'PROPOSED')}
                />
              ))}

              {indexes.skipped.length > 0 && (
                <div className="card">
                  <div className="card-title">Considered but not recommended</div>
                  <ul className="finding-list">
                    {indexes.skipped.map((s, i) => (
                      <li key={`${s.code}-${i}`} className="finding">
                        <span className="badge">{s.table}</span>
                        <div>
                          <strong>{s.columns.length ? `(${s.columns.join(', ')})` : s.code.replace(/_/g, ' ').toLowerCase()}</strong>
                          <p>{s.reason}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </>
      )}

      {approving && (
        <ConfirmDialog
          title={approving.kind === 'index' ? 'Approve this index recommendation?' : 'Approve this rewrite?'}
          confirmLabel="Approve"
          busy={busy === 'decision'}
          onCancel={() => setApproving(null)}
          onConfirm={() => decide(approving.kind, approving.item, 'APPROVED')}
        >
          <p>You are approving:</p>
          <pre className="sql-snippet">{approving.kind === 'index' ? `${approving.item.create_sql};` : approving.item.suggested_sql}</pre>
          <p className="muted small">
            This only records your decision in QueryLens. Your database is not modified and nothing is run.
            {approving.kind === 'index' ? ' The index will only be created when you explicitly confirm it in the Index Impact Simulator.' : ''}
          </p>
        </ConfirmDialog>
      )}

      {verifying && (
        <ConfirmDialog
          title="Run both queries to compare their results?"
          confirmLabel="Run the check"
          busy={busy === 'verify'}
          onCancel={() => setVerifying(null)}
          onConfirm={() => runVerify(verifying)}
        >
          <p>
            To check that the rewrite returns the same rows, QueryLens will run <strong>both</strong> the original query and the suggested one
            against <code>{rewrites?.database}</code> and compare the results.
          </p>
          <p className="muted small">
            Both run read-only, with the server time limit, and are compared up to 20,000 rows each. The slower one may take a moment.
            A match proves equivalence on today's data only.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
