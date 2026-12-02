import {
  Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { formatCompact, formatMs, meanTimeRows, perRunRows, rowsRows, seriesOf } from '../utils/benchmarkChart.js';

// Chart chrome from the reference palette: recessive hairline grid, muted axis text, ink for labels.
const GRID = '#e1e0d9';
const AXIS = '#c3c2b7';
const MUTED = '#898781';
const INK = '#0b0b0b';
const SURFACE = '#ffffff';
const tick = { fill: MUTED, fontSize: 12 };

function Swatch({ color }) {
  return <span className="legend-key" style={{ background: color }} aria-hidden="true" />;
}

/** Legend always shown for two series: identity never relies on colour alone. Text stays in ink, the swatch carries the colour. */
function SeriesLegend({ series }) {
  return (
    <ul className="chart-legend" aria-label="Chart legend">
      {Object.values(series).map((s) => (
        <li key={s.label}><Swatch color={s.color} />{s.label}</li>
      ))}
    </ul>
  );
}

function TooltipBox({ title, rows }) {
  return (
    <div className="chart-tooltip" role="status">
      <strong>{title}</strong>
      {rows.map((r) => (
        <div key={r.label}><Swatch color={r.color} />{r.label}: <strong>{r.value}</strong></div>
      ))}
    </div>
  );
}

// A dot with a 2px ring in the surface colour so it stays legible where the lines cross.
function RingDot({ cx, cy, stroke }) {
  if (cx == null || cy == null) return null;
  return <circle cx={cx} cy={cy} r={4} fill={stroke} stroke={SURFACE} strokeWidth={2} />;
}

function MeanChart({ result }) {
  const series = seriesOf(result);
  const data = meanTimeRows(result);
  return (
    <figure className="chart" aria-label="Average time per run">
      <figcaption>Average time per run (ms)</figcaption>
      <SeriesLegend series={series} />
      <div className="chart-body">
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={data} margin={{ top: 24, right: 16, bottom: 4, left: 8 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="name" tick={tick} axisLine={{ stroke: AXIS }} tickLine={false} />
            <YAxis tick={tick} axisLine={false} tickLine={false} tickFormatter={formatCompact} width={48} />
            <Tooltip
              cursor={{ fill: 'rgba(11,11,11,0.04)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload;
                return (
                  <TooltipBox
                    title={d.name}
                    rows={[
                      { label: 'Average', value: `${formatMs(d.mean)} ms`, color: d.color },
                      { label: 'Fastest / slowest run', value: `${formatMs(d.min)} / ${formatMs(d.max)} ms`, color: d.color },
                      { label: 'Spread (std. dev.)', value: `${formatMs(d.stdev)} ms`, color: d.color },
                    ]}
                  />
                );
              }}
            />
            <Bar dataKey="mean" barSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
              {data.map((d) => <Cell key={d.key} fill={d.color} />)}
              <LabelList dataKey="mean" position="top" formatter={(v) => `${formatMs(v)} ms`} fill={INK} fontSize={12} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

function RunsChart({ result }) {
  const series = seriesOf(result);
  const data = perRunRows(result);
  return (
    <figure className="chart" aria-label="Time of each measured run">
      <figcaption>Time of each measured run (ms)</figcaption>
      <SeriesLegend series={series} />
      <div className="chart-body">
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={data} margin={{ top: 12, right: 16, bottom: 4, left: 8 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="run" tick={tick} axisLine={{ stroke: AXIS }} tickLine={false}
              label={{ value: 'Run', position: 'insideBottom', offset: -2, fill: MUTED, fontSize: 12 }} height={36} />
            <YAxis tick={tick} axisLine={false} tickLine={false} tickFormatter={formatCompact} width={48} />
            <Tooltip
              cursor={{ stroke: AXIS }}
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                return (
                  <TooltipBox
                    title={`Run ${label}`}
                    rows={payload.map((p) => ({ label: series[p.dataKey].label, value: `${formatMs(p.value)} ms`, color: series[p.dataKey].color }))}
                  />
                );
              }}
            />
            {['original', 'optimized'].map((key) => (
              <Line key={key} type="linear" dataKey={key} stroke={series[key].color} strokeWidth={2} strokeLinecap="round"
                strokeLinejoin="round" dot={<RingDot stroke={series[key].color} />} activeDot={{ r: 6, stroke: SURFACE, strokeWidth: 2 }}
                isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

function RowsChart({ result }) {
  const series = seriesOf(result);
  const data = rowsRows(result);
  if (data.length === 0) return null;
  return (
    <figure className="chart" aria-label="Rows examined, read and returned">
      <figcaption>Rows: estimated, actually read, and returned</figcaption>
      <SeriesLegend series={series} />
      <div className="chart-body">
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={data} margin={{ top: 12, right: 16, bottom: 4, left: 8 }} barGap={2} barCategoryGap="30%">
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="measure" tick={tick} axisLine={{ stroke: AXIS }} tickLine={false} interval={0} />
            <YAxis tick={tick} axisLine={false} tickLine={false} tickFormatter={formatCompact} width={48} />
            <Tooltip
              cursor={{ fill: 'rgba(11,11,11,0.04)' }}
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                return (
                  <TooltipBox
                    title={label}
                    rows={payload.map((p) => ({ label: series[p.dataKey].label, value: Number(p.value).toLocaleString(), color: series[p.dataKey].color }))}
                  />
                );
              }}
            />
            <Bar dataKey="original" fill={series.original.color} barSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="optimized" fill={series.optimized.color} barSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="muted small">
        Estimated rows are the optimizer's guess; actual rows read are measured by EXPLAIN ANALYZE; rows returned is what the query sends back.
      </p>
    </figure>
  );
}

export default function BenchmarkCharts({ result }) {
  return (
    <div className="chart-grid">
      <MeanChart result={result} />
      <RunsChart result={result} />
      <RowsChart result={result} />
    </div>
  );
}
