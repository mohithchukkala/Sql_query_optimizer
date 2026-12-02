import { formatMs, seriesOf } from '../utils/benchmarkChart.js';

const num = (v) => (v == null ? '—' : Math.round(Number(v)).toLocaleString());
const list = (a) => (a.length ? a.join(', ') : 'none');

function Swatch({ color }) {
  return <span className="legend-key" style={{ background: color }} aria-hidden="true" />;
}

/** The data behind the charts, always available as a table (the accessible view of the same numbers). */
export default function BenchmarkTable({ result }) {
  const series = seriesOf(result);
  const sides = [['original', result.original], ['optimized', result.optimized]];
  const row = (label, get, hint) => (
    <tr key={label}>
      <th className="struct-label" title={hint}>{label}</th>
      {sides.map(([key, s]) => <td key={key}>{get(s)}</td>)}
    </tr>
  );
  return (
    <>
      <div className="table-wrap">
        <table className="table struct-table bench-table">
          <thead>
            <tr>
              <th />
              {sides.map(([key]) => <th key={key}><Swatch color={series[key].color} />{series[key].label}</th>)}
            </tr>
          </thead>
          <tbody>
            {row('Average time', (s) => `${formatMs(s.stats.mean_ms)} ms`, 'Mean of the measured runs')}
            {row('Median time', (s) => `${formatMs(s.stats.median_ms)} ms`)}
            {row('Fastest / slowest run', (s) => `${formatMs(s.stats.min_ms)} / ${formatMs(s.stats.max_ms)} ms`)}
            {row('Spread (std. dev.)', (s) => `${formatMs(s.stats.stdev_ms)} ms (${s.stats.cv_pct}% of the average)`, 'How much the runs varied')}
            {row('Warm-up run (not counted)', (s) => (s.stats.warmup_ms.length ? `${s.stats.warmup_ms.map(formatMs).join(', ')} ms` : 'none'),
              'Run first and discarded so the cache is warm')}
            {row('Rows returned', (s) => num(s.rows_returned))}
            {row('Estimated rows examined', (s) => num(s.est_rows_examined), "Optimizer's guess, not a measurement")}
            {row('Actual rows read', (s) => num(s.actual_rows_read), 'Measured by EXPLAIN ANALYZE')}
            {row('Index used', (s) => list(s.indexes_used))}
            {row('Full table scans', (s) => list(s.full_table_scans))}
            {row('Access', (s) => (s.access.length ? s.access.map((a) => `${a.table}: ${a.access_type}${a.key ? ` (${a.key})` : ''}`).join('; ') : '—'))}
            {row('Sort / temporary table', (s) => `${s.uses_filesort ? 'filesort' : 'no sort'} / ${s.uses_temporary_table ? 'temporary table' : 'no temp table'}`)}
          </tbody>
        </table>
      </div>
      <details className="raw-plan">
        <summary>Every measured run</summary>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Run</th><th>{series.original.label} (ms)</th><th>{series.optimized.label} (ms)</th></tr></thead>
            <tbody>
              {result.original.stats.runs_ms.map((ms, i) => (
                <tr key={i}><td>{i + 1}</td><td>{formatMs(ms)}</td><td>{formatMs(result.optimized.stats.runs_ms[i])}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
