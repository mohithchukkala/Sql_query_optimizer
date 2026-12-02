const SWATCHES = [
  ['bad', 'Likely inefficient', 'Full table scan of a sizeable table.'],
  ['warn', 'Worth a look', 'Sort, temporary table, hash join, full index scan, or an estimate far from reality.'],
  ['ok', 'Uses an index', 'Index lookup or range scan on a real table.'],
  ['neutral', 'Neutral', 'Filters, joins, aggregates and other operators.'],
  ['muted', 'Not executed', 'MySQL never needed to run this step.'],
];

export default function PlanLegend() {
  return (
    <div className="card plan-legend">
      <div className="card-title">Legend</div>
      <ul className="legend-list">
        {SWATCHES.map(([sev, name, text]) => (
          <li key={sev}>
            <span className={`legend-swatch plan-${sev}`} aria-hidden="true" />
            <span><strong>{name}.</strong> {text}</span>
          </li>
        ))}
      </ul>
      <ul className="plain-list small">
        <li><strong>Reading the diagram:</strong> data flows upward. Leaf nodes at the bottom read tables; the top node is the final result.</li>
        <li><strong>Arrows</strong> are labelled with the rows passed up. <em>~N rows (est.)</em> is the optimizer's guess; plain <em>N rows</em> was measured by EXPLAIN ANALYZE (rows per loop × loops). Thicker arrows carry more rows.</li>
        <li><strong>est.</strong> lines are estimates (cost is in optimizer units, not time). <strong>actual</strong> lines appear only after EXPLAIN ANALYZE and are measurements.</li>
        <li><strong>Click a node</strong> to inspect it. Drag the background to pan, scroll to zoom.</li>
      </ul>
    </div>
  );
}
