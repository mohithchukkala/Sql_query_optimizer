import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import HistoryDetail from '../components/HistoryDetail.jsx';
import { getHistory, getHistoryDetail, getHistoryFilters } from '../services/api.js';
import {
  EMPTY_FILTERS, KIND_LABEL, PAGE_SIZE, SOURCE_LABEL, filterProblem, hasFilters, historyParams, indexLabel, shorten, stashForReopen, timeText,
} from '../utils/history.js';

const COLUMNS = [
  { key: 'query', label: 'Query' },
  { key: 'database_name', label: 'Database', sortable: true },
  { key: 'kind', label: 'Type' },
  { key: 'actual_time_ms', label: 'Execution time', sortable: true },
  { key: 'index', label: 'Index usage' },
  { key: 'optimization_count', label: 'Recommendations', sortable: true },
  { key: 'analyzed_at', label: 'Last analyzed', sortable: true },
];

export default function QueryHistory() {
  const navigate = useNavigate();
  const [urlParams] = useSearchParams();
  const [form, setForm] = useState(EMPTY_FILTERS);
  const [applied, setApplied] = useState(EMPTY_FILTERS);
  const [problem, setProblem] = useState('');
  const [sort, setSort] = useState('analyzed_at');
  const [order, setOrder] = useState('desc');
  const [page, setPage] = useState(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [options, setOptions] = useState({ databases: [], kinds: [], slow_threshold_ms: null });
  const [selected, setSelected] = useState(() => (urlParams.get('query') ? Number(urlParams.get('query')) : null));
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState('');

  useEffect(() => { getHistoryFilters().then(setOptions).catch(() => {}); }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    getHistory(historyParams(applied, sort, order, page))
      .then((d) => { if (!cancelled) setData(d); })
      .catch((e) => { if (!cancelled) { setError(e.message); setData(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [applied, sort, order, page]);

  useEffect(() => {
    setDetail(null); setDetailError('');
    if (selected == null) return undefined;
    let cancelled = false;
    getHistoryDetail(selected)
      .then((d) => { if (!cancelled) setDetail(d); })
      .catch((e) => { if (!cancelled) setDetailError(e.message); });
    return () => { cancelled = true; };
  }, [selected]);

  function apply(next) {
    const p = filterProblem(next);
    setProblem(p);
    if (p) return;
    setApplied(next);
    setPage(0);
  }

  const change = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const changeAndApply = (key) => (e) => { const next = { ...form, [key]: e.target.value }; setForm(next); apply(next); };
  const clear = () => { setForm(EMPTY_FILTERS); setProblem(''); setApplied(EMPTY_FILTERS); setPage(0); };

  function sortBy(key) {
    if (key === sort) setOrder(order === 'asc' ? 'desc' : 'asc');
    else { setSort(key); setOrder(key === 'database_name' ? 'asc' : 'desc'); }
    setPage(0);
  }

  function reopen({ path, sql, database, optimizationId, simulationId }) {
    stashForReopen({ sql, database, optimizationId, simulationId });
    navigate(path);
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const filtered = hasFilters(applied);

  return (
    <>
      <div className="page-header">
        <h1>Query History</h1>
        <p>Every query you run or analyze is saved here with its measured time, plan summary, recommendations and benchmarks. Search it, filter it, and reopen any analysis.</p>
      </div>

      <form className="card" onSubmit={(e) => { e.preventDefault(); apply(form); }} aria-label="Search and filter">
        <div className="card-title">Search and filter</div>
        <div className="filter-bar">
          <label className="inline-field">Search
            <input className="filter-input" type="search" value={form.search} onChange={change('search')} placeholder="Text in the SQL or the database name" />
          </label>
          <label className="inline-field">Query type
            <select value={form.kind} onChange={changeAndApply('kind')}>
              <option value="">All types</option>
              {options.kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k] ?? k}</option>)}
            </select>
          </label>
          <label className="inline-field">Database
            <select value={form.database} onChange={changeAndApply('database')}>
              <option value="">All databases</option>
              {options.databases.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <label className="inline-field">Timing
            <select value={form.measured} onChange={changeAndApply('measured')}>
              <option value="">All queries</option>
              <option value="yes">Has a measured time</option>
              <option value="no">Never run or benchmarked</option>
            </select>
          </label>
          <label className="inline-field">Min time (ms)
            <input className="runs-input" type="number" min="0" step="any" value={form.minMs} onChange={change('minMs')} />
          </label>
          <label className="inline-field">Max time (ms)
            <input className="runs-input" type="number" min="0" step="any" value={form.maxMs} onChange={change('maxMs')} />
          </label>
        </div>
        {problem && <div className="alert alert-error" role="alert">{problem}</div>}
        <div className="btn-row">
          <button type="submit" className="btn btn-primary">Search</button>
          <button type="button" className="btn" onClick={clear} disabled={!hasFilters(form) && !filtered}>Clear filters</button>
        </div>
        <p className="muted small">The time filters use only queries that have a measured time. A query that was never run has no time, so it is not treated as fast.</p>
      </form>

      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {loading && <div className="alert alert-warn" role="status">Loading history…</div>}

      {!loading && data && data.total === 0 && !filtered && (
        <div className="card empty-state">
          <h2>No saved queries yet</h2>
          <p className="muted">
            Queries are saved automatically when you run one in the <Link to="/editor">SQL Query Editor</Link>, explain it in{' '}
            <Link to="/analysis">Query Analysis</Link>, or analyze it in <Link to="/recommendations">Recommendations</Link>.
          </p>
        </div>
      )}

      {!loading && data && data.total === 0 && filtered && (
        <div className="card empty-state">
          <h2>No saved queries match</h2>
          <p className="muted">Nothing in the history fits these filters.</p>
          <button className="btn" onClick={clear}>Clear filters</button>
        </div>
      )}

      {data && data.total > 0 && (
        <div className="card">
          <div className="card-title">
            {data.total.toLocaleString()} saved {data.total === 1 ? 'query' : 'queries'}{filtered ? ' match' : ''}
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {COLUMNS.map((c) => (
                    <th key={c.key} className={c.sortable ? 'sortable' : undefined}
                      aria-sort={c.sortable && c.key === sort ? (order === 'asc' ? 'ascending' : 'descending') : undefined}>
                      {c.sortable ? (
                        <button className="link-btn sort-btn" onClick={() => sortBy(c.key)}>
                          {c.label}{c.key === sort ? (order === 'asc' ? ' ▲' : ' ▼') : ''}
                        </button>
                      ) : c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => {
                  const idx = indexLabel(item);
                  return (
                    <tr key={item.query_id} className={selected === item.query_id ? 'row-active' : ''}>
                      <td>
                        <button className="link-btn" title={item.query_text} onClick={() => setSelected(item.query_id)}>{shorten(item.query_text)}</button>
                      </td>
                      <td>{item.database_name}</td>
                      <td>{item.query_kind ? <span className="badge">{KIND_LABEL[item.query_kind] ?? item.query_kind}</span> : '—'}</td>
                      <td>
                        {item.actual_time_ms == null ? <span className="muted">not measured</span> : (
                          <>{timeText(item.actual_time_ms, item.actual_time_source)} <span className="muted small">({SOURCE_LABEL[item.actual_time_source]})</span></>
                        )}
                      </td>
                      <td><span className={`badge ${idx.tone}`}>{idx.text}</span></td>
                      <td>
                        {item.optimization_count}
                        {item.benchmark_count > 0 && <span className="muted small"> · {item.benchmark_count} benchmarked</span>}
                      </td>
                      <td>{item.analyzed_at}</td>
                    </tr>
                  );
                })}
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

      {detailError && <div className="alert alert-error" role="alert">{detailError}</div>}
      {detail && <HistoryDetail detail={detail} onReopen={reopen} onClose={() => setSelected(null)} />}
    </>
  );
}
