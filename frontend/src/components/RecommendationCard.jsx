import { useState } from 'react';

const LEVEL_BADGE = { high: 'badge-ok', medium: 'badge-warn', low: 'badge' };
const STATUS_BADGE = { PROPOSED: 'badge', APPROVED: 'badge-ok', REJECTED: 'badge-error', APPLIED: 'badge-ok' };
const STATUS_LABEL = { PROPOSED: 'Awaiting your decision', APPROVED: 'Approved', REJECTED: 'Rejected', APPLIED: 'Applied' };
const num = (v) => (v == null ? '—' : Number(v).toLocaleString());

function formatBytes(n) {
  if (n == null) return '—';
  if (n < 1024) return `${n} bytes`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

/** One index recommendation: why, evidence, benefit, drawbacks, the SQL, and approve/reject. */
export default function RecommendationCard({ rec, busy, onApprove, onReject, onReset }) {
  const [copied, setCopied] = useState('');

  async function copy(label, text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(''), 1800);
    } catch {
      setCopied('failed');
    }
  }

  const ev = rec.evidence;
  const decided = rec.status === 'APPROVED' || rec.status === 'REJECTED';
  const canDecide = rec.id != null && rec.status !== 'APPLIED';

  return (
    <article className="card rec-card" aria-label={`Index recommendation for ${rec.table}`}>
      <header className="rec-head">
        <div>
          <h2 className="rec-title">Index on <code>{rec.table}</code> ({rec.columns.map((c) => c.name).join(', ')})</h2>
          <div className="badge-row">
            <span className={`badge ${LEVEL_BADGE[rec.benefit.level]}`}>{rec.benefit.level} expected benefit</span>
            <span className="badge">{rec.kind === 'composite' ? 'composite' : 'single-column'}</span>
            <span className={`badge ${STATUS_BADGE[rec.status]}`}>{STATUS_LABEL[rec.status]}</span>
          </div>
        </div>
      </header>

      <div className="rec-columns">
        {rec.reasons.map((r) => {
          const dir = rec.columns.find((c) => c.name === r.column)?.direction;
          return (
            <span key={r.column} className="chip" title={r.role}>
              {r.column}{dir === 'DESC' ? ' DESC' : ''} <span className="muted">· {r.role}</span>
            </span>
          );
        })}
      </div>

      <h3 className="sub-title">Why this index</h3>
      <p>{rec.explanation}</p>
      {rec.plan_note && <p className="muted small">{rec.plan_note}</p>}

      <h3 className="sub-title">Potential benefit <span className="muted small">(estimate)</span></h3>
      <p>{rec.benefit.summary}</p>
      {rec.benefit.rows_before != null && rec.benefit.rows_after != null && (
        <div className="rows-compare" aria-label="Estimated rows examined before and after">
          <div><span className="metric-value">{num(rec.benefit.rows_before)}</span><span className="metric-label">rows examined now</span></div>
          <span className="rows-arrow" aria-hidden="true">→</span>
          <div><span className="metric-value">{num(rec.benefit.rows_after)}</span><span className="metric-label">rows with the index</span></div>
        </div>
      )}

      <h3 className="sub-title">Evidence from your data</h3>
      <table className="table struct-table">
        <tbody>
          <tr><th className="struct-label">Table rows</th><td>{num(ev.table_rows)}</td></tr>
          {Object.entries(ev.distinct_values).map(([col, n]) => (
            <tr key={col}><th className="struct-label">Distinct <code>{col}</code></th><td>{num(n)}</td></tr>
          ))}
          {ev.composite_distinct != null && <tr><th className="struct-label">Distinct combinations</th><td>{num(ev.composite_distinct)}</td></tr>}
          {ev.matched_rows != null && (
            <tr><th className="struct-label">Rows your filter matches</th><td>{num(ev.matched_rows)}{ev.matched_pct != null ? ` (${ev.matched_pct}% of the table)` : ''}</td></tr>
          )}
          <tr><th className="struct-label">Source</th><td>{ev.source}</td></tr>
        </tbody>
      </table>

      <h3 className="sub-title">Drawbacks</h3>
      <ul className="plain-list">
        {rec.drawbacks.map((d) => <li key={d}>{d}</li>)}
      </ul>
      {rec.storage_bytes_estimate != null && (
        <p className="muted small">Storage estimate: about {formatBytes(rec.storage_bytes_estimate)} (rough).</p>
      )}

      <h3 className="sub-title">SQL</h3>
      <pre className="sql-snippet rec-sql">{rec.create_sql};</pre>
      <div className="btn-row">
        <button className="btn" onClick={() => copy('create', `${rec.create_sql};`)}>
          {copied === 'create' ? 'Copied!' : 'Copy CREATE INDEX'}
        </button>
        <button className="btn" onClick={() => copy('drop', `${rec.drop_sql};`)} title="Statement to undo this index later">
          {copied === 'drop' ? 'Copied!' : 'Copy DROP INDEX (undo)'}
        </button>
        {copied === 'failed' && <span className="muted small">Copy is blocked by the browser. Select the SQL and copy it manually.</span>}
      </div>

      <div className="rec-decision">
        {canDecide ? (
          <div className="btn-row">
            <button className="btn btn-primary" onClick={() => onApprove(rec)} disabled={busy || rec.status === 'APPROVED'}>Approve</button>
            <button className="btn" onClick={() => onReject(rec)} disabled={busy || rec.status === 'REJECTED'}>Reject</button>
            {decided && <button className="btn" onClick={() => onReset(rec)} disabled={busy}>Reset decision</button>}
          </div>
        ) : rec.status === 'APPLIED' ? (
          <p className="muted small">QueryLens created this index in your database from the Index Impact Simulator. Drop it there to change your decision.</p>
        ) : (
          <p className="muted small">Decisions can't be saved for this run (the history database was unavailable).</p>
        )}
        <p className="muted small">
          Approving records your decision only. QueryLens does <strong>not</strong> change your database here;
          the index is created later, with your explicit confirmation, in the Index Impact Simulator.
        </p>
      </div>
    </article>
  );
}
