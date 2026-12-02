import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import SlowQueryDetail from '../components/SlowQueryDetail.jsx';
import { useConnection } from '../hooks/useConnection.js';
import {
  executeSql, explainPlan, getHistoryFilters, getIndexRecommendations, getLimits, getRewriteSuggestions, getSlowQueries, setSlowThreshold,
} from '../services/api.js';
import { KIND_LABEL, SOURCE_LABEL, shorten, stashForReopen, timeText } from '../utils/history.js';
import { SLOW_PAGE_SIZE, overThreshold, parseThreshold, remeasureMessage, slowParams } from '../utils/slowQueries.js';

const COLUMNS = [
  { key: 'query', label: 'Query' },
  { key: 'database_name', label: 'Database', sortable: true },
  { key: 'actual_time_ms', label: 'Execution time', sortable: true },
  { key: 'over', label: 'Over threshold' },
  { key: 'causes', label: 'Possible causes' },
  { key: 'recs', label: 'Recommendations' },
  { key: 'executed_at', label: 'Measured', sortable: true },
];

export default function SlowQueries() {
  const navigate = useNavigate();
  const { conn, dropConnection } = useConnection();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [databases, setDatabases] = useState([]);
  const [database, setDatabase] = useState('');
  const [sort, setSort] = useState('actual_time_ms');
  const [order, setOrder] = useState('desc');
  const [page, setPage] = useState(0);
  const [input, setInput] = useState('');
  const [thresholdState, setThresholdState] = useState({ saving: false, problem: '', saved: '' });
  const [selectedId, setSelectedId] = useState(null);
  const [busy, setBusy] = useState('');
  const [analysis, setAnalysis] = useState(null);
  const [outcome, setOutcome] = useState(null);       // {tone, text} of the last re-measure
  const [actionError, setActionError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [limits, setLimits] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    getHistoryFilters().then((f) => setDatabases(f.databases)).catch(() => {});
    getLimits().then(setLimits).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    getSlowQueries(slowParams(database, sort, order, page))
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setInput((cur) => (cur === '' ? String(d.threshold_ms) : cur));
      })
      .catch((e) => { if (!cancelled) { setError(e.message); setData(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [database, sort, order, page, reload]);

  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const item = data?.items.find((i) => i.query_id === selectedId) ?? null;
  const threshold = data?.threshold_ms ?? null;

  async function saveThreshold(e) {
    e.preventDefault();
    const { value, problem } = parseThreshold(input);
    if (problem) { setThresholdState({ saving: false, problem, saved: '' }); return; }
    setThresholdState({ saving: true, problem: '', saved: '' });
    try {
      const saved = await setSlowThreshold(value);
      setThresholdState({ saving: false, problem: '', saved: `Slow-query threshold saved: ${saved.threshold_ms.toLocaleString()} ms. The Dashboard uses the same threshold.` });
      setPage(0);
      refresh();
    } catch (err) {
      setThresholdState({ saving: false, problem: err.message, saved: '' });
    }
  }

  function sortBy(key) {
    if (key === sort) setOrder(order === 'asc' ? 'desc' : 'asc');
    else { setSort(key); setOrder(key === 'database_name' ? 'asc' : 'desc'); }
    setPage(0);
  }

  async function analyzeAgain() {
    if (!item) return;
    setBusy('analyze'); setActionError(''); setOutcome(null);
    const [plan, index, rewrites] = await Promise.allSettled([
      explainPlan(item.query_text, item.database_name),
      getIndexRecommendations(item.query_text, item.database_name),
      getRewriteSuggestions(item.query_text, item.database_name),
    ]);
    const failed = [plan, index, rewrites].find((r) => r.status === 'rejected' && r.reason?.status === 401);
    if (failed) dropConnection();
    const msg = (r) => (r.status === 'rejected' ? r.reason.message : '');
    setAnalysis({
      queryId: item.query_id,
      plan: plan.status === 'fulfilled' ? plan.value : null, planError: msg(plan),
      index: index.status === 'fulfilled' ? index.value : { recommendations: [], notes: [] }, indexError: msg(index),
      rewrites: rewrites.status === 'fulfilled' ? rewrites.value : { suggestions: [] }, rewriteError: msg(rewrites),
    });
    setBusy('');
    refresh(); // the saved plan and recommendations just changed
  }

  async function remeasure() {
    if (!item) return;
    setBusy('remeasure'); setActionError(''); setOutcome(null);
    try {
      const result = await executeSql(item.query_text, item.database_name);
      setOutcome({ queryId: item.query_id, ...remeasureMessage(result, threshold) });
    } catch (err) {
      if (err.status === 401) dropConnection();
      setActionError(err.message);
    } finally {
      setBusy(''); setConfirming(false);
      refresh(); // the new time (or the new stop at the limit) is now the saved one
    }
  }

  function reopen({ path, sql, database: db, optimizationId, simulationId }) {
    stashForReopen({ sql, database: db, optimizationId, simulationId });
    navigate(path);
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / SLOW_PAGE_SIZE)) : 1;

  return (
    <>
      <div className="page-header">
        <h1>Slow Queries</h1>
        <p>Queries whose measured time is above your threshold, taken from the saved history, with possible causes and recommendations. Analyze them again, or re-measure them.</p>
      </div>

      <form className="card" onSubmit={saveThreshold} aria-label="Slow-query threshold">
        <div className="card-title">Slow-query threshold</div>
        <div className="filter-bar">
          <label className="inline-field">Threshold (ms)
            <input className="runs-input" inputMode="numeric" value={input} onChange={(e) => setInput(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-primary" disabled={thresholdState.saving}>{thresholdState.saving ? 'Saving…' : 'Save threshold'}</button>
          <label className="inline-field">Database
            <select value={database} onChange={(e) => { setDatabase(e.target.value); setPage(0); }}>
              <option value="">All databases</option>
              {databases.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
        </div>
        {thresholdState.problem && <div className="alert alert-error" role="alert">{thresholdState.problem}</div>}
        {thresholdState.saved && <div className="alert alert-ok" role="status">{thresholdState.saved}</div>}
        <p className="muted small">
          A query is slow when its measured time is strictly above the threshold (1 ms to 1 hour). The setting is saved in QueryLens only; nothing in your database changes.
        </p>
      </form>

      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {actionError && <div className="alert alert-error" role="alert">{actionError}</div>}
      {outcome && <div className={`alert ${outcome.tone}`} role="status">{outcome.text}</div>}
      {loading && <div className="alert alert-warn" role="status">Loading slow queries…</div>}

      {!loading && data && data.total === 0 && (
        <div className="card empty-state">
          <h2>No slow queries</h2>
          <p className="muted">
            No saved query has a measured time above {data.threshold_ms.toLocaleString()} ms{database ? ` in ${database}` : ''}. Queries appear here after you run them in the{' '}
            <Link to="/editor">SQL Query Editor</Link>, explain-analyze them in <Link to="/analysis">Query Analysis</Link>, or benchmark a rewrite. Lowering the threshold shows more.
          </p>
        </div>
      )}

      {data && data.total > 0 && (
        <div className="card">
          <div className="card-title">{data.total.toLocaleString()} slow {data.total === 1 ? 'query' : 'queries'} (over {data.threshold_ms.toLocaleString()} ms)</div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {COLUMNS.map((c) => (
                    <th key={c.key} className={c.sortable ? 'sortable' : undefined}
                      aria-sort={c.sortable && c.key === sort ? (order === 'asc' ? 'ascending' : 'descending') : undefined}>
                      {c.sortable ? (
                        <button className="link-btn sort-btn" onClick={() => sortBy(c.key)}>{c.label}{c.key === sort ? (order === 'asc' ? ' ▲' : ' ▼') : ''}</button>
                      ) : c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.items.map((i) => (
                  <tr key={i.query_id} className={selectedId === i.query_id ? 'row-active' : ''}>
                    <td><button className="link-btn" title={i.query_text} onClick={() => { setSelectedId(i.query_id); setActionError(''); }}>{shorten(i.query_text)}</button></td>
                    <td>{i.database_name}</td>
                    <td>
                      <strong>{timeText(i.actual_time_ms, i.actual_time_source)}</strong>{' '}
                      <span className="muted small">({SOURCE_LABEL[i.actual_time_source] ?? 'measured'})</span>
                    </td>
                    <td>{overThreshold(i)}</td>
                    <td>
                      {i.causes.length === 0
                        ? <span className="muted">{i.needs_plan ? 'no plan saved' : 'none found'}</span>
                        : i.causes.slice(0, 3).map((c) => <span key={c.code} className="chip" title={c.evidence}>{c.title}</span>)}
                      {i.causes.length > 3 && <span className="muted small"> +{i.causes.length - 3} more</span>}
                    </td>
                    <td>{i.optimizations.length === 0 ? <span className="muted">none saved</span> : i.optimizations.length}</td>
                    <td>{i.executed_at ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <button className="btn" onClick={() => setPage(page - 1)} disabled={page === 0}>Previous</button>
            <span>Page {page + 1} of {pages}</span>
            <button className="btn" onClick={() => setPage(page + 1)} disabled={page + 1 >= pages}>Next</button>
          </div>
        </div>
      )}

      {item && (
        <SlowQueryDetail
          item={item} thresholdMs={threshold} connected={!!conn} busy={busy} analysis={analysis}
          onAnalyze={analyzeAgain} onRemeasure={() => setConfirming(true)} onReopen={reopen} onClose={() => setSelectedId(null)}
        />
      )}

      {data && data.notes.length > 0 && data.total > 0 && (
        <div className="card">
          <div className="card-title">About these numbers</div>
          <ul className="plain-list small">{data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
      )}

      {confirming && item && (
        <ConfirmDialog title="Run this query once to measure it?" confirmLabel="Run and measure" busy={busy === 'remeasure'}
          onCancel={() => setConfirming(false)} onConfirm={remeasure}>
          <p>QueryLens will run this query <strong>once</strong> on <code>{item.database_name}</code> and save the measured time.</p>
          <p className="muted small">
            It runs read-only with the usual limits{limits ? `: it is stopped after ${limits.timeout_seconds} s and at most ${limits.max_rows.toLocaleString()} rows are fetched` : ''}.
            If it reaches the time limit, it is saved as "at least" that long. A slow query puts extra load on the database while it runs.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
