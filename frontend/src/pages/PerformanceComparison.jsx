import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import BenchmarkCharts from '../components/BenchmarkCharts.jsx';
import BenchmarkResultCard from '../components/BenchmarkResultCard.jsx';
import BenchmarkTable from '../components/BenchmarkTable.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { useConnection } from '../hooks/useConnection.js';
import { usePersistentState } from '../hooks/usePersistentState.js';
import { getBenchmark, getBenchmarkCandidates, getBenchmarkHistory, runBenchmark } from '../services/api.js';
import { VERDICT, formatMs } from '../utils/benchmarkChart.js';

export default function PerformanceComparison() {
  const { conn, dropConnection } = useConnection();
  const [candidates, setCandidates] = useState(null);
  const [selectedId, setSelectedId] = usePersistentState('querylens_bench_sel', null);
  const [runs, setRuns] = useState(5);
  const [result, setResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setCandidates(await getBenchmarkCandidates());
    } catch (e) {
      setError(e.message);
      setCandidates([]);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const selected = candidates?.find((c) => c.optimization_id === selectedId) ?? null;

  // Load the saved benchmarks of the selected rewrite, and show the latest one.
  useEffect(() => {
    setResult(null);
    setHistory([]);
    if (selectedId == null) return undefined;
    let cancelled = false;
    getBenchmarkHistory(selectedId)
      .then(async (h) => {
        if (cancelled) return;
        setHistory(h);
        if (h.length) {
          const latest = await getBenchmark(h[0].id);
          if (!cancelled) setResult(latest);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selectedId]);

  async function onRun() {
    setBusy('run'); setError('');
    try {
      const r = await runBenchmark(selectedId, runs, true);
      setResult(r);
      setHistory(await getBenchmarkHistory(selectedId));
      await refresh();
    } catch (e) {
      if (e.status === 401) dropConnection();
      setError(e.message);
    } finally { setBusy(''); setConfirming(false); }
  }

  async function openPast(id) {
    setError('');
    try { setResult(await getBenchmark(id)); } catch (e) { setError(e.message); }
  }

  const ready = candidates?.filter((c) => c.eligible) ?? [];
  const notReady = candidates?.filter((c) => !c.eligible) ?? [];
  const canRun = !!conn && selected?.eligible && !busy;

  return (
    <>
      <div className="page-header">
        <h1>Performance Comparison</h1>
        <p>Measure an approved rewrite against the original query with real executions, and see whether it is actually faster.</p>
      </div>

      <div className="card">
        <div className="card-title">How the measurement works</div>
        <ul className="plain-list small">
          <li>A rewrite can be benchmarked once you have <strong>approved</strong> it and <strong>verified</strong> that it returns the same rows (Recommendations page).</li>
          <li>Each query first runs a <strong>warm-up</strong> that is discarded, then several <strong>measured runs</strong> alternating between the two queries, so caching helps both equally.</li>
          <li>Times are wall-clock milliseconds including transferring every row. Differences smaller than the run-to-run variation are reported as <strong>no clear difference</strong>, never as an improvement.</li>
        </ul>
      </div>

      {!conn && <div className="alert alert-warn">Not connected. <Link to="/connection">Connect to a database</Link> to run a benchmark. Saved results can still be viewed.</div>}
      {error && <div className="alert alert-error" role="alert">{error}</div>}

      {candidates && candidates.length === 0 && (
        <div className="card empty-state">
          <h2>No rewrites to benchmark yet</h2>
          <p className="muted">
            Open <Link to="/recommendations">Recommendations</Link>, analyze a query that has a rewrite suggestion, click <strong>Check equivalence</strong>,
            then <strong>Approve</strong> it. It will appear here.
          </p>
        </div>
      )}

      {candidates && candidates.length > 0 && (
        <div className="card">
          <div className="card-title">Choose a rewrite</div>
          <label className="inline-field">Rewrite
            <select value={selectedId ?? ''} onChange={(e) => setSelectedId(e.target.value === '' ? null : Number(e.target.value))} className="wide-select">
              <option value="">Select a rewrite…</option>
              {ready.length > 0 && (
                <optgroup label="Ready to benchmark">
                  {ready.map((c) => <option key={c.optimization_id} value={c.optimization_id}>#{c.optimization_id} · {c.title} · {c.database}</option>)}
                </optgroup>
              )}
              {notReady.length > 0 && (
                <optgroup label="Not ready yet">
                  {notReady.map((c) => <option key={c.optimization_id} value={c.optimization_id}>#{c.optimization_id} · {c.title} · {c.database}</option>)}
                </optgroup>
              )}
            </select>
          </label>

          {selected && (
            <>
              <div className="sql-compare">
                <div><h3 className="sub-title">Original query</h3><pre className="sql-snippet">{selected.original_sql}</pre></div>
                <div><h3 className="sub-title">Suggested query</h3><pre className="sql-snippet rec-sql">{selected.suggested_sql}</pre></div>
              </div>
              <div className="badge-row">
                <span className={`badge ${selected.status === 'APPROVED' ? 'badge-ok' : ''}`}>{selected.status === 'APPROVED' ? 'Approved' : 'Not approved'}</span>
                <span className={`badge ${selected.equivalence === 'VERIFIED' ? 'badge-ok' : selected.equivalence === 'MISMATCH' ? 'badge-error' : 'badge-warn'}`}>
                  {selected.equivalence === 'VERIFIED' ? 'Same results verified' : selected.equivalence === 'MISMATCH' ? 'Different results' : 'Equivalence not checked'}
                </span>
                <span className="badge">database: {selected.database}</span>
                <span className="badge">{selected.benchmark_count} earlier benchmark{selected.benchmark_count === 1 ? '' : 's'}</span>
              </div>
              {selected.blocked_reason && (
                <div className="alert alert-warn">{selected.blocked_reason} <Link to="/recommendations">Go to Recommendations</Link></div>
              )}
              <div className="btn-row editor-actions">
                <label className="inline-field">Measured runs per query
                  <input type="number" min="3" max="20" value={runs}
                    onChange={(e) => setRuns(Math.max(3, Math.min(20, Number(e.target.value) || 5)))} className="runs-input" />
                </label>
                <button className="btn btn-primary" onClick={() => setConfirming(true)} disabled={!canRun}
                  title={selected.eligible ? 'Runs both queries several times against your database' : selected.blocked_reason}>
                  {busy === 'run' ? 'Benchmarking…' : 'Run benchmark'}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {busy === 'run' && <div className="alert alert-warn" role="status">Benchmarking. This runs both queries several times and can take up to a minute.</div>}

      {result && (
        <>
          <BenchmarkResultCard result={result} />

          {result.runs >= 1 && (
            <div className="card">
              <div className="card-title">Graphs</div>
              <BenchmarkCharts result={result} />
            </div>
          )}

          <div className="card">
            <div className="card-title">Numbers behind the graphs</div>
            <BenchmarkTable result={result} />
          </div>
        </>
      )}

      {history.length > 0 && (
        <div className="card">
          <div className="card-title">Earlier benchmarks of this rewrite</div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>When</th><th>Runs</th><th>Original</th><th>Optimized</th><th>Change</th><th>Verdict</th><th /></tr></thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id} className={result?.id === h.id ? 'row-active' : ''}>
                    <td>{h.measured_at}</td><td>{h.runs}</td>
                    <td>{formatMs(h.original_mean_ms)} ms</td><td>{formatMs(h.optimized_mean_ms)} ms</td>
                    <td>{h.improvement_pct == null ? '—' : `${h.improvement_pct}%`}</td>
                    <td>{h.verdict ? VERDICT[h.verdict]?.label ?? h.verdict : '—'}</td>
                    <td><button className="link-btn" onClick={() => openPast(h.id)}>Show</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {confirming && selected && (
        <ConfirmDialog
          title="Run both queries several times?"
          confirmLabel="Run benchmark"
          busy={busy === 'run'}
          onCancel={() => setConfirming(false)}
          onConfirm={onRun}
        >
          <p>
            QueryLens will run the original and the suggested query <strong>{runs + 1} times each</strong> (1 warm-up and {runs} measured)
            against <code>{selected.database}</code>, plus one EXPLAIN ANALYZE of each.
          </p>
          <p className="muted small">
            Everything runs read-only with the server time limit, and the whole benchmark stops after 60 seconds.
            Expect extra load on the database while it runs.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
