import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import BenchmarkCharts from '../components/BenchmarkCharts.jsx';
import BenchmarkResultCard from '../components/BenchmarkResultCard.jsx';
import BenchmarkTable from '../components/BenchmarkTable.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import SimulatorPlanCompare from '../components/SimulatorPlanCompare.jsx';
import { useConnection } from '../hooks/useConnection.js';
import { usePersistentState } from '../hooks/usePersistentState.js';
import {
  dropSimulatedIndex, getBenchmark, getBenchmarkHistory, getSimulatorCandidates, getSimulatorPreview, runSimulation,
} from '../services/api.js';
import { VERDICT, formatMs } from '../utils/benchmarkChart.js';
import { STATUS_LABEL, candidateLabel, describeFailure, dropButtonLabel, resultsBadge } from '../utils/simulator.js';

export default function IndexSimulator() {
  const { conn, dropConnection } = useConnection();
  const [candidates, setCandidates] = useState(null);
  const [selectedId, setSelectedId] = usePersistentState('querylens_sim_sel', null);
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [runs, setRuns] = useState(5);
  const [result, setResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState(null);   // {tone, text}
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState('');   // 'run' | 'drop' | ''

  const refreshCandidates = useCallback(async () => {
    try {
      setCandidates(await getSimulatorCandidates());
    } catch (e) {
      setProblem({ tone: 'alert-error', text: e.message });
      setCandidates([]);
    }
  }, []);
  useEffect(() => { refreshCandidates(); }, [refreshCandidates]);

  const selected = candidates?.find((c) => c.optimization_id === selectedId) ?? null;
  const connected = !!conn;

  const refreshPreview = useCallback(async () => {
    if (selectedId == null || !connected) { setPreview(null); setPreviewError(''); return; }
    try {
      setPreview(await getSimulatorPreview(selectedId));
      setPreviewError('');
    } catch (e) {
      if (e.status === 401) dropConnection();
      setPreview(null);
      setPreviewError(e.message);
    }
  }, [selectedId, connected, dropConnection]);
  useEffect(() => { refreshPreview(); }, [refreshPreview, selected?.status]);

  // Saved simulations of the selected index: show the latest one.
  useEffect(() => {
    setResult(null); setHistory([]);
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

  async function afterChange() {
    await Promise.all([refreshCandidates(), refreshPreview()]);
  }

  async function onRun() {
    setBusy('run'); setProblem(null); setNotice('');
    try {
      const r = await runSimulation(selectedId, runs, true);
      setResult(r);
      setHistory(await getBenchmarkHistory(selectedId));
      setNotice(`The index "${r.index_name}" now exists in ${r.database}. It stays there until you drop it.`);
    } catch (e) {
      if (e.status === 401) dropConnection();
      setProblem(describeFailure(e));
    } finally {
      setBusy(''); setConfirming('');
      await afterChange();   // the real state of the database may have changed, even on an error
    }
  }

  async function onDrop() {
    setBusy('drop'); setProblem(null); setNotice('');
    try {
      const out = await dropSimulatedIndex(selectedId, true);
      setNotice(out.message);
    } catch (e) {
      if (e.status === 401) dropConnection();
      setProblem(describeFailure(e));
    } finally {
      setBusy(''); setConfirming('');
      await afterChange();
    }
  }

  async function openPast(id) {
    setProblem(null);
    try { setResult(await getBenchmark(id)); } catch (e) { setProblem({ tone: 'alert-error', text: e.message }); }
  }

  const ready = candidates?.filter((c) => c.status === 'APPROVED') ?? [];
  const created = candidates?.filter((c) => c.status === 'APPLIED') ?? [];
  const canRun = connected && preview?.can_simulate && !busy;
  const canDrop = connected && preview?.can_drop && !busy;

  return (
    <>
      <div className="page-header">
        <h1>Index Impact Simulator</h1>
        <p>Create an approved index for real, measure the query before and after it, and drop the index again if it does not help.</p>
      </div>

      <div className="alert alert-warn" role="note">
        <strong>This page changes your database.</strong> Pressing <em>Create index and measure</em> adds a real index to the table, after you confirm
        the exact statement. It stays until you drop it here; QueryLens never drops an index on its own.
      </div>

      <div className="card">
        <div className="card-title">How it works and what protects you</div>
        <ul className="plain-list small">
          <li>Only an index recommendation you have <strong>approved</strong> (Recommendations page) can be created, and only after you confirm the statement shown.</li>
          <li>QueryLens first runs your query on its own. If it fails or is too slow to measure, <strong>no index is created</strong>. It also checks that the table, columns and index name are as expected and the table is not larger than the limit.</li>
          <li>The index is built online (<code>ALGORITHM=INPLACE, LOCK=NONE</code>): if MySQL cannot do that without blocking writes, it refuses and nothing changes.</li>
          <li>It needs MySQL's <strong>INDEX</strong> privilege on the database. QueryLens never changes permissions or passwords.</li>
          <li>Before and after are measured one after the other (the index cannot exist and not exist at once), each with a discarded warm-up run. Only a difference larger than the run-to-run variation is called faster or slower.</li>
          <li>The cost of keeping the index up to date (slower inserts, updates and deletes) and its disk space are <strong>not measured</strong>.</li>
        </ul>
      </div>

      {!connected && <div className="alert alert-warn">Not connected. <Link to="/connection">Connect to a database</Link> to preview or run a simulation. Saved results can still be viewed.</div>}
      {problem && <div className={`alert ${problem.tone}`} role="alert">{problem.text}</div>}
      {notice && <div className="alert alert-ok" role="status">{notice}</div>}

      {candidates && candidates.length === 0 && (
        <div className="card empty-state">
          <h2>No approved index recommendations</h2>
          <p className="muted">
            Open <Link to="/recommendations">Recommendations</Link>, analyze a query that needs an index, and click <strong>Approve</strong>. Approving only records your decision;
            the index will then appear here.
          </p>
        </div>
      )}

      {candidates && candidates.length > 0 && (
        <div className="card">
          <div className="card-title">Choose an index</div>
          <label className="inline-field">Index
            <select value={selectedId ?? ''} onChange={(e) => { setSelectedId(e.target.value === '' ? null : Number(e.target.value)); setProblem(null); setNotice(''); }} className="wide-select">
              <option value="">Select an index…</option>
              {ready.length > 0 && <optgroup label="Approved, not created yet">{ready.map((c) => <option key={c.optimization_id} value={c.optimization_id}>{candidateLabel(c)}</option>)}</optgroup>}
              {created.length > 0 && <optgroup label="Created by QueryLens (still in your database)">{created.map((c) => <option key={c.optimization_id} value={c.optimization_id}>{candidateLabel(c)}</option>)}</optgroup>}
            </select>
          </label>

          {selected && (
            <>
              <h3 className="sub-title">Query it should speed up</h3>
              <pre className="sql-snippet">{selected.query_text}</pre>
              <div className="badge-row">
                <span className={`badge ${selected.status === 'APPLIED' ? 'badge-warn' : 'badge-ok'}`}>{STATUS_LABEL[selected.status] ?? selected.status}</span>
                <span className="badge">database: {selected.database}</span>
                <span className="badge">table: {selected.table}</span>
                {selected.benefit_level && <span className="badge">{selected.benefit_level} expected benefit</span>}
                <span className="badge">{selected.simulation_count} earlier simulation{selected.simulation_count === 1 ? '' : 's'}</span>
              </div>
            </>
          )}
        </div>
      )}

      {selected && connected && previewError && <div className="alert alert-error" role="alert">{previewError}</div>}

      {selected && preview && (
        <div className="card" aria-label="Preview">
          <div className="card-title">What would happen (read from your database now)</div>
          <div className="badge-row">
            <span className="badge">engine: {preview.engine ?? 'unknown'}</span>
            <span className="badge">about {preview.table_rows_estimate == null ? 'an unknown number of' : preview.table_rows_estimate.toLocaleString()} rows (estimate)</span>
            <span className="badge">limit: {preview.limits.max_table_rows.toLocaleString()} rows</span>
            <span className={`badge ${preview.index_exists_now ? 'badge-warn' : ''}`}>{preview.index_exists_now ? 'index exists now' : 'index does not exist yet'}</span>
          </div>
          <h3 className="sub-title">Statement QueryLens would run</h3>
          <pre className="sql-snippet rec-sql">{preview.create_statement}</pre>
          <p className="muted small">
            Existing indexes on {preview.table}: {preview.existing_indexes.length === 0 ? 'none' : preview.existing_indexes.map((i) => `${i.name} (${i.columns.join(', ')})`).join('; ')}.
            To undo it later QueryLens would run: <code>{preview.drop_statement}</code>
          </p>
          {preview.conflicts.map((c) => <div key={c.code} className="alert alert-error" role="alert">{c.message}</div>)}
          {preview.conflicts.length === 0 && preview.blocked_reason && <div className="alert alert-warn">{preview.blocked_reason}</div>}

          <div className="btn-row editor-actions">
            <label className="inline-field">Measured runs per phase
              <input type="number" min="3" max="20" value={runs} aria-label="Measured runs per phase"
                onChange={(e) => setRuns(Math.max(3, Math.min(20, Number(e.target.value) || 5)))} className="runs-input" />
            </label>
            <button className="btn btn-primary" onClick={() => setConfirming('run')} disabled={!canRun}
              title={preview.can_simulate ? 'Creates a real index after you confirm' : preview.blocked_reason ?? ''}>
              {busy === 'run' ? 'Creating and measuring…' : 'Create index and measure'}
            </button>
            {preview.can_drop && (
              <button className="btn" onClick={() => setConfirming('drop')} disabled={!canDrop}>
                {busy === 'drop' ? 'Working…' : dropButtonLabel(preview)}
              </button>
            )}
          </div>
        </div>
      )}

      {busy === 'run' && <div className="alert alert-warn" role="status">Measuring the query, creating the index, then measuring again. This can take a few minutes on a large table; keep this page open.</div>}

      {result && (
        <>
          <BenchmarkResultCard result={result} />
          <div className="card">
            <div className="card-title">
              Did the results stay the same? <span className={`badge ${resultsBadge(result).tone}`}>{resultsBadge(result).label}</span>
            </div>
            {result.results_note && <p>{result.results_note}</p>}
            <h3 className="sub-title">Execution plan before and after</h3>
            <SimulatorPlanCompare result={result} />
          </div>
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
          <div className="card-title">Earlier simulations of this index</div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>When</th><th>Runs</th><th>Before index</th><th>After index</th><th>Change</th><th>Verdict</th><th /></tr></thead>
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

      {confirming === 'run' && preview && (
        <ConfirmDialog title="Create a real index in your database?" confirmLabel="Create index and measure" busy={busy === 'run'}
          onCancel={() => setConfirming('')} onConfirm={onRun}>
          <p>QueryLens will run this statement on <code>{preview.database}</code>:</p>
          <pre className="sql-snippet rec-sql">{preview.create_statement}</pre>
          <p>
            Before it, your query runs {runs + 1} times (1 warm-up and {runs} measured); after it, the same again, plus one EXPLAIN ANALYZE each time.
            Queries are read-only and limited to {preview.limits.query_timeout_seconds} s each.
          </p>
          <p className="muted small">
            The index <strong>stays in your database</strong> until you drop it here. It is built online; if MySQL cannot do that without blocking writes, or
            the table is in use for more than {preview.limits.lock_wait_seconds} s, it stops and nothing changes. Expect extra load while it builds.
          </p>
        </ConfirmDialog>
      )}

      {confirming === 'drop' && preview && (
        <ConfirmDialog title={preview.index_exists_now ? 'Drop this index?' : 'Reset this index\'s status?'} confirmLabel={dropButtonLabel(preview)} busy={busy === 'drop'}
          onCancel={() => setConfirming('')} onConfirm={onDrop}>
          {preview.index_exists_now ? (
            <>
              <p>QueryLens will run this statement on <code>{preview.database}</code>:</p>
              <pre className="sql-snippet rec-sql">{preview.drop_statement}</pre>
              <p className="muted small">Queries that rely on the index will get slower again. Your saved simulation results are kept, and the recommendation goes back to Approved.</p>
            </>
          ) : (
            <p>The index is no longer in your database. Nothing will be dropped; the recommendation just goes back to Approved.</p>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
