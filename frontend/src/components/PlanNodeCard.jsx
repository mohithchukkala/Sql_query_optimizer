import { Handle, Position } from 'reactflow';
import { FLAG_INFO, KIND_INFO, shorten } from '../utils/planGraph.js';

const num = (v, d = 0) => (v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d }));

/** One operation of the real execution plan. Estimated and actual figures are always on separate lines. */
export default function PlanNodeCard({ data, selected }) {
  const { node, severity, analyzed } = data;
  const info = KIND_INFO[node.kind] || KIND_INFO.OTHER;
  const target = [node.table && `on ${node.table}`, node.index && `index ${node.index}`].filter(Boolean).join(' · ');
  const measured = analyzed && !node.never_executed && node.actual_rows != null;

  return (
    <div className={`plan-card plan-${severity}${selected ? ' is-selected' : ''}`} title={node.operation}>
      <Handle type="target" position={Position.Bottom} className="plan-handle" isConnectable={false} />
      <div className="plan-card-head">
        <span className="plan-kind">{info.label}</span>
        {node.flags.filter((f) => FLAG_INFO[f]).map((f) => (
          <span key={f} className={`plan-flag plan-flag-${FLAG_INFO[f].severity}`}>{FLAG_INFO[f].label}</span>
        ))}
      </div>
      <div className="plan-card-op">{shorten(node.operation)}</div>
      {target && <div className="plan-card-target">{target}</div>}
      <div className="plan-card-metrics">
        <div><span className="plan-m-tag">est.</span> cost {num(node.est_cost, 1)} · rows {num(node.est_rows)}</div>
        {analyzed && (
          <div>
            <span className="plan-m-tag plan-m-actual">actual</span>{' '}
            {measured
              ? `${num(node.actual_ms, 2)} ms · rows ${num(node.actual_rows, 2)} · ${num(node.loops)}×`
              : 'not executed'}
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Top} className="plan-handle" isConnectable={false} />
    </div>
  );
}
