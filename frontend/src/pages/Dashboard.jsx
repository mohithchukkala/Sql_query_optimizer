import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ComparisonChart, IndexUsageChart } from '../components/DashboardCharts.jsx';
import { getDashboard, getHistoryFilters } from '../services/api.js';
import { VERDICT, formatMs } from '../utils/benchmarkChart.js';
import { SOURCE_LABEL, indexLabel, shorten, timeText } from '../utils/history.js';

const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Every figure on this page is computed by the backend from the stored history. Nothing here is typed in or estimated. */
export default function Dashboard() {
  const [database, setDatabase] = useState('');
  const [databases, setDatabases] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => { getHistoryFilters().then((f) => setDatabases(f.databases)).catch(() => {}); }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    getDashboard(database)
      .then((d) => { if (!cancelled) setData(d); })
      .catch((e) => { if (!cancelled) { setError(e.message); setData(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [database]);

  const t = data?.totals;
  const empty = t && t.queries_analyzed === 0;

  return (
    <>
      <div className="page-header">
        <h1>Dashboard</h1>
        <p>A summary of the queries QueryLens has analyzed, computed from the saved history.</p>
      </div>

      <div className="card">
        <label className="inline-field">Database
          <select value={database} onChange={(e) => setDatabase(e.target.value)}>
            <option value="">All databases</option>
            {databases.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {loading && <div className="alert alert-warn" role="status">Loading dashboard…</div>}

      {!loading && empty && (
        <div className="card empty-state">
          <h2>Nothing to show yet</h2>
          <p className="muted">
            {database ? `No queries have been saved for ${database}.` : 'No queries have been saved.'} Run a query in the{' '}
            <Link to="/editor">SQL Query Editor</Link>, or explain one in <Link to="/analysis">Query Analysis</Link>, and it will appear here.
          </p>
        </div>
      )}

      {t && !empty && (
        <>
          <div className="metric-grid">
            <div className="metric-card">
              <span className="metric-value">{t.queries_analyzed.toLocaleString()}</span>
              <span className="metric-label">Queries analyzed</span>
              <span className="metric-note">{plural(t.queries_with_time, 'has a measured time', 'have a measured time')}</span>
            </div>
            <div className="metric-card">
              <span className="metric-value">{t.average_ms == null ? '—' : <>{formatMs(t.average_ms)} <small>ms</small></>}</span>
              <span className="metric-label">Average execution time</span>
              <span className="metric-note">
                {t.average_ms == null ? 'No query has a measured time yet.' : `Over the ${plural(t.queries_with_time, 'query', 'queries')} with a measured time; slowest ${formatMs(t.max_ms)} ms.`}
                {(t.timed_out_queries ?? 0) > 0 && ` ${plural(t.timed_out_queries, 'query stopped at the time limit is', 'queries stopped at the time limit are')} not included, because only a lower bound is known.`}
              </span>
            </div>
            <div className="metric-card">
              <span className="metric-value">{t.slow_queries.toLocaleString()}</span>
              <span className="metric-label">Slow queries</span>
              <span className="metric-note">Measured time above {t.slow_threshold_ms.toLocaleString()} ms (the slow-query threshold). <Link to="/slow-queries">See slow queries</Link></span>
            </div>
            <div className="metric-card">
              <span className="metric-value">{t.recommendations.toLocaleString()}</span>
              <span className="metric-label">Optimization recommendations</span>
              <span className="metric-note">{t.recommendations_by_kind.INDEX} index, {t.recommendations_by_kind.REWRITE} rewrite</span>
            </div>
            <div className="metric-card">
              <span className="metric-value">{t.successful_optimizations.toLocaleString()}</span>
              <span className="metric-label">Successful optimizations</span>
              <span className="metric-note">
                Rewrites and indexes whose latest result was clearly faster, out of {plural(t.optimizations_benchmarked, 'measured optimization', 'measured optimizations')}.
              </span>
            </div>
          </div>

          <div className="card">
            <div className="card-title">Benchmark results</div>
            {t.optimizations_benchmarked === 0 ? (
              <p className="muted">Nothing has been measured yet. Approve and verify a rewrite, then run it in <Link to="/performance">Performance Comparison</Link>, or try an approved index in the <Link to="/index-simulator">Index Simulator</Link>.</p>
            ) : (
              <>
                <div className="badge-row">
                  {Object.entries(VERDICT).map(([key, v]) => (
                    <span key={key} className={`badge ${v.tone}`}>{v.label}: {t.verdicts[key] ?? 0}</span>
                  ))}
                </div>
                <p className="muted small">
                  Only the latest result of each rewrite or index counts. One that measured slower, or with no clear difference, is shown as such and is never counted as a success.
                </p>
              </>
            )}
          </div>

          <div className="card">
            <div className="card-title">Graphs</div>
            <div className="chart-grid">
              {data.comparisons.length > 0
                ? <ComparisonChart comparisons={data.comparisons} />
                : (
                  <div className="empty-state">
                    <h3 className="sub-title">Performance comparison</h3>
                    <p className="muted">Graphs appear after a rewrite is benchmarked.</p>
                  </div>
                )}
              <IndexUsageChart usage={data.index_usage} />
            </div>
            <p className="muted small">
              Index recommendations: {Object.entries(data.index_usage.index_recommendations_by_status).map(([s, n]) => `${n} ${s.toLowerCase()}`).join(', ')}.
            </p>
          </div>

          <div className="card">
            <div className="card-title">Recent query analyses</div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Query</th><th>Database</th><th>Execution time</th><th>Index usage</th><th>Last analyzed</th><th /></tr></thead>
                <tbody>
                  {data.recent.map((r) => {
                    const idx = indexLabel(r);
                    return (
                      <tr key={r.query_id}>
                        <td title={r.query_text}>{shorten(r.query_text, 70)}</td>
                        <td>{r.database_name}</td>
                        <td>
                          {r.actual_time_ms == null ? <span className="muted">not measured</span>
                            : <>{timeText(r.actual_time_ms, r.actual_time_source)} <span className="muted small">({SOURCE_LABEL[r.actual_time_source]})</span></>}
                        </td>
                        <td><span className={`badge ${idx.tone}`}>{idx.text}</span></td>
                        <td>{r.analyzed_at}</td>
                        <td><Link to={`/history?query=${r.query_id}`}>Open</Link></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p><Link to="/history">See the full query history</Link></p>
          </div>

          <div className="card">
            <div className="card-title">How these numbers are calculated</div>
            <ul className="plain-list small">{data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
        </>
      )}
    </>
  );
}
