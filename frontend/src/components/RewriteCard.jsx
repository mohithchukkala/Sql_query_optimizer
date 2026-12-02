import { useState } from 'react';

const SEVERITY_BADGE = { high: 'badge-error', medium: 'badge-warn', low: 'badge' };
const STATUS_BADGE = { PROPOSED: 'badge', APPROVED: 'badge-ok', REJECTED: 'badge-error', APPLIED: 'badge-ok' };
const STATUS_LABEL = { PROPOSED: 'Awaiting your decision', APPROVED: 'Approved', REJECTED: 'Rejected', APPLIED: 'Applied' };
const EQUIV = {
  NOT_CHECKED: ['badge', 'Equivalence not checked yet'],
  VERIFIED: ['badge-ok', 'Same results on current data'],
  MISMATCH: ['badge-error', 'Different results'],
  INCONCLUSIVE: ['badge-warn', 'Check inconclusive'],
};
const VERDICT_BADGE = { lower_estimate: 'badge-ok', same_estimate: 'badge', higher_estimate: 'badge-warn', unknown: 'badge' };
const VERDICT_LABEL = {
  lower_estimate: 'Lower estimate', same_estimate: 'Similar estimate', higher_estimate: 'Higher estimate', unknown: 'No estimate',
};
const num = (v) => (v == null ? '—' : Number(v).toLocaleString());

function DigestRow({ label, d }) {
  return (
    <tr>
      <th className="struct-label">{label}</th>
      <td>{num(d.est_rows_examined)}</td>
      <td>{d.est_cost == null ? '—' : Number(d.est_cost).toLocaleString(undefined, { maximumFractionDigits: 1 })}</td>
      <td>
        {d.access.length === 0 ? '—' : d.access.map((a) => `${a.table}: ${a.access_type}${a.key ? ` (${a.key})` : ''}`).join('; ')}
        {d.uses_filesort ? '; filesort' : ''}{d.uses_temporary_table ? '; temporary table' : ''}
      </td>
    </tr>
  );
}

/** A rewrite suggestion (with validation, plan estimate, equivalence check) or a piece of advice. */
export default function RewriteCard({ s, busy, onVerify, onApprove, onReject, onReset }) {
  const [copied, setCopied] = useState('');

  async function copy() {
    try {
      await navigator.clipboard.writeText(`${s.suggested_sql};`);
      setCopied('ok');
      setTimeout(() => setCopied(''), 1800);
    } catch {
      setCopied('failed');
    }
  }

  if (s.kind === 'advice') {
    return (
      <article className="card rec-card advice-card" aria-label={`Advice: ${s.title}`}>
        <div className="badge-row">
          <span className={`badge ${SEVERITY_BADGE[s.severity]}`}>{s.severity}</span>
          <span className="badge">advice, no automatic rewrite</span>
        </div>
        <h2 className="rec-title">{s.title}</h2>
        <p>{s.explanation}</p>
      </article>
    );
  }

  const eq = EQUIV[s.equivalence.status];
  const cmp = s.plan_comparison;
  const decided = s.status === 'APPROVED' || s.status === 'REJECTED';
  const canDecide = s.id != null;

  return (
    <article className="card rec-card rewrite-card" aria-label={`SQL rewrite: ${s.title}`}>
      <div className="badge-row">
        <span className="badge badge-warn">rewrite</span>
        <span className="badge">{s.rule_code.replace(/REWRITE_/g, '').replace(/\+/g, ' + ').toLowerCase().replace(/_/g, ' ')}</span>
        <span className={`badge ${STATUS_BADGE[s.status]}`}>{STATUS_LABEL[s.status]}</span>
      </div>
      <h2 className="rec-title">{s.title}</h2>
      <p>{s.explanation}</p>

      <h3 className="sub-title">What changes</h3>
      <ul className="change-list">
        {s.changes.map((c, i) => (
          <li key={i}>
            <div><span className="muted small">before</span><pre className="sql-snippet change-before">{c.before}</pre></div>
            <div><span className="muted small">after</span><pre className="sql-snippet change-after">{c.after}</pre></div>
          </li>
        ))}
      </ul>

      <div className="sql-compare">
        <div><h3 className="sub-title">Original query</h3><pre className="sql-snippet">{s.original_sql}</pre></div>
        <div><h3 className="sub-title">Suggested query</h3><pre className="sql-snippet rec-sql">{s.suggested_sql}</pre></div>
      </div>
      <div className="btn-row">
        <button className="btn" onClick={copy}>{copied === 'ok' ? 'Copied!' : 'Copy suggested SQL'}</button>
        {copied === 'failed' && <span className="muted small">Copy is blocked by the browser. Select the SQL and copy it manually.</span>}
      </div>

      {s.assumptions.length > 0 && (
        <>
          <h3 className="sub-title">This is only equivalent because</h3>
          <ul className="plain-list">{s.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
        </>
      )}

      <h3 className="sub-title">Checked before showing</h3>
      <div className="badge-row">
        <span className={`badge ${s.validation.syntax_ok ? 'badge-ok' : 'badge-error'}`}>valid SQL syntax</span>
        <span className={`badge ${s.validation.read_only_select ? 'badge-ok' : 'badge-error'}`}>single read-only SELECT</span>
        <span className={`badge ${s.validation.mysql_accepts ? 'badge-ok' : 'badge-error'}`}>accepted by MySQL (EXPLAIN, not run)</span>
      </div>

      {cmp && (
        <>
          <h3 className="sub-title">Optimizer estimates <span className="muted small">(not measurements)</span></h3>
          <div className="table-wrap">
            <table className="table struct-table">
              <thead><tr><th /><th>Est. rows examined</th><th>Est. cost (units)</th><th>Access</th></tr></thead>
              <tbody>
                <DigestRow label="Original" d={cmp.original} />
                <DigestRow label="Suggested" d={cmp.suggested} />
              </tbody>
            </table>
          </div>
          <p><span className={`badge ${VERDICT_BADGE[cmp.verdict]}`}>{VERDICT_LABEL[cmp.verdict]}</span> <span className="small">{cmp.note}</span></p>
        </>
      )}

      <h3 className="sub-title">Does it return the same result?</h3>
      <p>
        <span className={`badge ${eq[0]}`}>{eq[1]}</span>{' '}
        {s.equivalence.detail
          ? <span className="small">{s.equivalence.detail}</span>
          : <span className="small muted">QueryLens does not claim this rewrite is correct until you check it. The check runs both queries.</span>}
      </p>
      <div className="btn-row">
        <button className="btn" onClick={() => onVerify(s)} disabled={busy || s.id == null}
          title="Runs the original and the suggestion (read-only, time-limited) and compares the results">
          {s.equivalence.status === 'NOT_CHECKED' || s.equivalence.status === 'INCONCLUSIVE' ? 'Check equivalence' : 'Check again'}
        </button>
      </div>

      <div className="rec-decision">
        {canDecide ? (
          <div className="btn-row">
            <button className="btn btn-primary" onClick={() => onApprove(s)} disabled={busy || s.status === 'APPROVED'}>Approve</button>
            <button className="btn" onClick={() => onReject(s)} disabled={busy || s.status === 'REJECTED'}>Reject</button>
            {decided && <button className="btn" onClick={() => onReset(s)} disabled={busy}>Reset decision</button>}
          </div>
        ) : (
          <p className="muted small">Decisions and checks can't be saved for this run (the history database was unavailable).</p>
        )}
        <p className="muted small">
          Approving records your decision only. QueryLens never runs a suggested query on its own, and it does not
          call a query "optimized" unless measurements show it.
        </p>
      </div>
    </article>
  );
}
