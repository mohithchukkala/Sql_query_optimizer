import { VERDICT, formatMs, headline, seriesOf } from '../utils/benchmarkChart.js';

/** The verdict, headline figure, key numbers, explanation and caveats of one benchmark or index simulation. */
export default function BenchmarkResultCard({ result }) {
  const head = headline(result);
  const series = seriesOf(result);
  return (
    <div className="card">
      <div className="card-title">
        Result <span className={`badge ${VERDICT[result.verdict].tone}`}>{VERDICT[result.verdict].label}</span>
        <span className="muted small"> measured {result.measured_at} on {result.database}</span>
      </div>
      <div className="hero">
        <span className={`hero-figure hero-${result.verdict}`}>{head.big}</span>
        <span className="hero-caption">{head.small}</span>
      </div>
      <div className="metrics">
        <div className="metric"><span className="metric-value">{formatMs(result.original.stats.mean_ms)} ms</span><span className="metric-label">{series.original.short}, average of {result.runs} runs</span></div>
        <div className="metric"><span className="metric-value">{formatMs(result.optimized.stats.mean_ms)} ms</span><span className="metric-label">{series.optimized.short}, average of {result.runs} runs</span></div>
        <div className="metric"><span className="metric-value">{result.improvement_pct}%</span><span className="metric-label">change in average time (negative = slower)</span></div>
        <div className="metric"><span className="metric-value">{result.median_improvement_pct}%</span><span className="metric-label">change in median time</span></div>
      </div>
      <p>{result.explanation}</p>
      <h3 className="sub-title">What to keep in mind</h3>
      <ul className="plain-list small">{result.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
    </div>
  );
}
