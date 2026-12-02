import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { SERIES, VERDICT, formatCompact, formatMs } from '../utils/benchmarkChart.js';
import { describeBenchmark } from '../utils/history.js';

// Same chart chrome and series colours as the benchmark graphs (reference palette, validated for colour-blind separation).
const GRID = '#e1e0d9';
const AXIS = '#c3c2b7';
const MUTED = '#898781';
const INK = '#0b0b0b';
const tick = { fill: MUTED, fontSize: 12 };

const Swatch = ({ color }) => <span className="legend-key" style={{ background: color }} aria-hidden="true" />;

/** Chart rows for the comparison graph: one row per benchmarked rewrite, in the order the backend sent them (newest first). */
export function comparisonRows(comparisons) {
  return comparisons.map((c) => ({
    id: c.optimization_id,
    name: `#${c.optimization_id}`,
    label: c.label,
    kind: c.kind ?? 'REWRITE',
    original: c.original_mean_ms,
    optimized: c.optimized_mean_ms,
    verdict: c.verdict,
    result: describeBenchmark({ verdict: c.verdict, improvement_pct: c.improvement_pct }),
  }));
}

/** Index usage buckets, as counts of saved queries. Unknown is its own bucket, never folded into another. */
export function indexUsageRows(u) {
  return [
    { name: 'Full table scan', count: u.full_table_scan },
    { name: 'Uses an index', count: u.uses_index },
    { name: 'No index needed', count: u.neither },
    { name: 'Not known', count: u.unknown },
  ];
}

export function ComparisonChart({ comparisons }) {
  const data = comparisonRows(comparisons);
  return (
    <figure className="chart" aria-label="Original and optimized average time for each benchmarked rewrite or simulated index">
      <figcaption>Average time of each benchmarked rewrite or simulated index (ms), latest result</figcaption>
      <ul className="chart-legend" aria-label="Chart legend">
        {Object.values(SERIES).map((s) => <li key={s.label}><Swatch color={s.color} />{s.label}</li>)}
      </ul>
      <div className="chart-body">
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={data} margin={{ top: 12, right: 16, bottom: 4, left: 8 }} barGap={2} barCategoryGap="30%">
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="name" tick={tick} axisLine={{ stroke: AXIS }} tickLine={false} interval={0} />
            <YAxis tick={tick} axisLine={false} tickLine={false} tickFormatter={formatCompact} width={48} />
            <Tooltip
              cursor={{ fill: 'rgba(11,11,11,0.04)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload;
                return (
                  <div className="chart-tooltip" role="status">
                    <strong>{d.label}</strong>
                    <div><Swatch color={SERIES.original.color} />{d.kind === 'INDEX' ? 'Before index' : 'Original'}: <strong>{formatMs(d.original)} ms</strong></div>
                    <div><Swatch color={SERIES.optimized.color} />{d.kind === 'INDEX' ? 'After index' : 'Optimized'}: <strong>{formatMs(d.optimized)} ms</strong></div>
                    <div>Result: <strong>{VERDICT[d.verdict]?.label ?? 'Unknown'}</strong> ({d.result})</div>
                  </div>
                );
              }}
            />
            <Bar dataKey="original" fill={SERIES.original.color} barSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="optimized" fill={SERIES.optimized.color} barSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details>
        <summary>Show the numbers</summary>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Rewrite or index</th><th>Original</th><th>Optimized</th><th>Result</th></tr></thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.id}>
                  <td>{d.name} {d.label}</td><td>{formatMs(d.original)} ms</td><td>{formatMs(d.optimized)} ms</td>
                  <td><span className={`badge ${VERDICT[d.verdict]?.tone ?? ''}`}>{VERDICT[d.verdict]?.label ?? 'Unknown'}</span> {d.result}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {data.some((d) => d.kind === 'INDEX') && (
        <p className="muted small">For an index, "Original" is the same query before the index existed and "Optimized" is that query after it.</p>
      )}
    </figure>
  );
}

export function IndexUsageChart({ usage }) {
  const data = indexUsageRows(usage);
  return (
    <figure className="chart" aria-label="How many saved queries scan a full table or use an index">
      <figcaption>Saved queries by index usage</figcaption>
      <div className="chart-body">
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={data} margin={{ top: 24, right: 16, bottom: 4, left: 8 }} barCategoryGap="40%">
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="name" tick={tick} axisLine={{ stroke: AXIS }} tickLine={false} interval={0} />
            <YAxis tick={tick} axisLine={false} tickLine={false} allowDecimals={false} width={40} />
            <Tooltip
              cursor={{ fill: 'rgba(11,11,11,0.04)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload;
                return <div className="chart-tooltip" role="status"><strong>{d.name}</strong><div>{d.count} saved {d.count === 1 ? 'query' : 'queries'}</div></div>;
              }}
            />
            <Bar dataKey="count" barSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
              {data.map((d) => <Cell key={d.name} fill={SERIES.original.color} />)}
              <LabelList dataKey="count" position="top" fill={INK} fontSize={12} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="muted small">From the latest saved plan of each query. Queries that were never explained are counted as not known.</p>
      <details>
        <summary>Show the numbers</summary>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Index usage</th><th>Saved queries</th></tr></thead>
            <tbody>{data.map((d) => <tr key={d.name}><td>{d.name}</td><td>{d.count}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
