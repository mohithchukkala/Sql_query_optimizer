import { useMemo } from 'react';
import ReactFlow, { Background, Controls, MarkerType, MiniMap } from 'reactflow';
import 'reactflow/dist/style.css';
import PlanNodeCard from './PlanNodeCard.jsx';
import { buildGraph } from '../utils/planGraph.js';

const nodeTypes = { plan: PlanNodeCard }; // defined once: React Flow warns if this object changes between renders

const MINIMAP_COLORS = { bad: '#b91c1c', warn: '#b45309', ok: '#15803d', neutral: '#6b7690', muted: '#c4cad8' };

/** Interactive diagram of a real execution plan. `planNodes` is the `tree` array from the backend. */
export default function PlanGraph({ planNodes, analyzed, selectedId, onSelect }) {
  const { nodes, edges } = useMemo(() => {
    const g = buildGraph(planNodes, { analyzed });
    return {
      nodes: g.nodes.map((n) => ({ ...n, selected: n.id === selectedId })),
      edges: g.edges.map((e) => ({ ...e, markerEnd: { type: MarkerType.ArrowClosed } })),
    };
  }, [planNodes, analyzed, selectedId]);

  return (
    <div className="plan-flow" data-testid="plan-flow">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodeClick={(_, node) => onSelect(node.id)}
        onPaneClick={() => onSelect(null)}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
        fitView
        fitViewOptions={{ padding: 0.15 }}
        minZoom={0.2}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable nodeColor={(n) => MINIMAP_COLORS[n.data?.severity] || '#6b7690'} />
      </ReactFlow>
    </div>
  );
}
