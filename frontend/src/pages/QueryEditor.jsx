import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import DataTable from '../components/DataTable.jsx';
import QueryStructure from '../components/QueryStructure.jsx';
import SqlEditor from '../components/SqlEditor.jsx';
import { usePersistentState } from '../hooks/usePersistentState.js';
import {
  executeSql, getCurrentConnection, getDatabases, getLimits, getTableDetail, getTables, getToken, parseSql, setToken,
} from '../services/api.js';

const EXAMPLES = [
  ['Full scan: filter on unindexed column', "SELECT * FROM employees WHERE department_id = 10"],
  ['Index lookup: unique email', "SELECT * FROM employees WHERE email = 'emp1500@querylens.test'"],
  ['Function in WHERE (YEAR)', "SELECT employee_id, joining_date FROM employees WHERE YEAR(joining_date) = 2022"],
  ['JOIN customers and orders', "SELECT c.name, o.order_id, o.total_amount\nFROM customers c JOIN orders o ON o.customer_id = c.customer_id\nWHERE c.city = 'Chennai'"],
  ['GROUP BY with aggregates', "SELECT department_id, COUNT(*) AS headcount, AVG(salary) AS avg_salary\nFROM employees GROUP BY department_id"],
  ['Sort without index', "SELECT employee_id, salary FROM employees ORDER BY salary DESC LIMIT 100"],
  ['IN subquery', "SELECT name FROM customers\nWHERE customer_id IN (SELECT customer_id FROM orders WHERE total_amount > 990)"],
  ['Correlated subquery', "SELECT e.employee_id, e.salary\nFROM employees e\nWHERE e.salary > (SELECT AVG(salary) FROM employees WHERE department_id = e.department_id)\nLIMIT 50"],
];

export default function QueryEditor() {
  const [sqlText, setSqlText] = usePersistentState('querylens_sql', '');
  const [database, setDatabase] = usePersistentState('querylens_db', '');
  const [conn, setConn] = useState(null);
  const [databases, setDatabases] = useState([]);
  const [schema, setSchema] = useState({});
  const [limits, setLimits] = useState(null);

  const [busy, setBusy] = useState('');
  const [analysis, setAnalysis] = useState(null); // ParseResponse
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    getLimits().then(setLimits).catch(() => {});
    if (!getToken()) return;
    getCurrentConnection()
      .then(async (info) => {
        setConn(info);
        const dbs = await getDatabases();
        setDatabases(dbs);
        setDatabase((cur) => (dbs.includes(cur) ? cur : info.database && dbs.includes(info.database) ? info.database : dbs[0] || ''));
      })
      .catch(() => setToken(null));
  }, [setDatabase]);

  // Table and column names for autocomplete.
  useEffect(() => {
    if (!conn || !database) { setSchema({}); return undefined; }
    let cancelled = false;
    (async () => {
      try {
        const tables = (await getTables(database)).slice(0, 40);
        const details = await Promise.all(tables.map((t) => getTableDetail(database, t.name)));
        if (!cancelled) setSchema(Object.fromEntries(details.map((d) => [d.name, d.columns.map((c) => c.name)])));
      } catch { if (!cancelled) setSchema({}); }
    })();
    return () => { cancelled = true; };
  }, [conn, database]);

  async function analyze() {
    const res = await parseSql(sqlText);
    setAnalysis(res);
    return res;
  }

  async function onAnalyze() {
    setBusy('analyze'); setError(''); setResult(null);
    try { await analyze(); } catch (e) { setError(e.message); } finally { setBusy(''); }
  }

  async function onExecute() {
    if (!sqlText.trim() || busy) return;
    setBusy('execute'); setError(''); setResult(null);
    try {
      const res = await analyze();
      if (!res.ok || !res.validation.executable) return;
      if (!conn) { setError('Connect to a database first to execute queries.'); return; }
      setResult(await executeSql(sqlText, database));
    } catch (e) {
      if (e.status === 401) { setToken(null); setConn(null); }
      setError(e.message);
    } finally { setBusy(''); }
  }

  function onClear() {
    setSqlText(''); setAnalysis(null); setResult(null); setError('');
  }

  const v = analysis?.validation;
  return (
    <>
      <div className="page-header">
        <h1>SQL Query Editor</h1>
        <p>Write a SELECT query, analyze its structure, and run it safely. Press Ctrl+Enter to execute.</p>
      </div>

      {!conn && (
        <div className="alert alert-warn">
          Not connected. <strong>Analyze</strong> works without a connection; to <strong>Execute</strong>,
          {' '}<Link to="/connection">connect to a database</Link> first.
        </div>
      )}

      <div className="card">
        <div className="editor-toolbar">
          <label className="inline-field">Database
            <select value={database} onChange={(e) => setDatabase(e.target.value)} disabled={!conn}>
              {databases.length === 0 && <option value="">—</option>}
              {databases.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <label className="inline-field">Examples
            <select value="" onChange={(e) => { if (e.target.value !== '') setSqlText(EXAMPLES[Number(e.target.value)][1]); }}>
              <option value="">Load an example…</option>
              {EXAMPLES.map(([label], i) => <option key={label} value={i}>{label}</option>)}
            </select>
          </label>
        </div>

        <SqlEditor value={sqlText} onChange={setSqlText} onRun={onExecute} schema={schema} />

        <div className="btn-row editor-actions">
          <button className="btn btn-primary" onClick={onExecute} disabled={!!busy || !sqlText.trim()} title="Run the query (Ctrl+Enter)">
            {busy === 'execute' ? 'Executing…' : 'Execute'}
          </button>
          <button className="btn" onClick={onAnalyze} disabled={!!busy || !sqlText.trim()} title="Parse and validate without running">
            {busy === 'analyze' ? 'Analyzing…' : 'Analyze'}
          </button>
          <button className="btn" onClick={onClear} disabled={!!busy}>Clear</button>
          <Link to="/analysis" className="btn" title="Open this query in the plan analyzer">View execution plan</Link>
          {limits && (
            <span className="muted small limits-note">
              Safety limits: read-only SELECT · {limits.timeout_seconds}s timeout · max {limits.max_rows.toLocaleString()} rows
            </span>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}

      {analysis && !analysis.ok && (
        <div className="alert alert-error" role="alert">
          <strong>Syntax error</strong>
          <ul className="plain-list">
            {analysis.syntax_errors.map((e, i) => (
              <li key={i}>{e.line ? `Line ${e.line}${e.col ? `, column ${e.col}` : ''}: ` : ''}{e.message}</li>
            ))}
          </ul>
        </div>
      )}

      {analysis?.ok && v && !v.executable && (
        <div className="alert alert-error" role="alert">
          <strong>This statement cannot be executed</strong>
          <ul className="plain-list">{v.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </div>
      )}

      {analysis?.ok && v?.executable && v.warnings.length > 0 && (
        <div className="alert alert-warn">{v.warnings.join(' ')}</div>
      )}

      {result && (
        <div className="card">
          <div className="card-title">Result</div>
          <div className="metrics">
            <div className="metric"><span className="metric-value">{result.row_count.toLocaleString()}</span><span className="metric-label">rows returned</span></div>
            <div className="metric" title={result.elapsed_note}>
              <span className="metric-value">{result.elapsed_ms.toLocaleString(undefined, { maximumFractionDigits: 1 })} ms</span>
              <span className="metric-label">wall-clock time</span>
            </div>
            <div className="metric"><span className="metric-value">{result.database}</span><span className="metric-label">database</span></div>
          </div>
          {result.truncated && (
            <div className="alert alert-warn">
              Showing the first {result.limits.max_rows.toLocaleString()} rows. The query returns more; add a LIMIT or a stricter WHERE.
            </div>
          )}
          <p className="muted small">Time includes network transfer and fetching rows. It is not the optimizer's estimated cost.</p>
          <DataTable columns={result.columns} rows={result.rows} />
        </div>
      )}

      {analysis?.ok && analysis.parsed && (
        <div className="card">
          <div className="card-title">Query structure</div>
          <QueryStructure parsed={analysis.parsed} />
        </div>
      )}
    </>
  );
}
