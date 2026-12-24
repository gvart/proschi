import { useMemo } from 'react';
import DiagramCanvas from '../components/Diagram/DiagramCanvas';
import { withEdgeLoads, withNodeLoads } from '../components/Diagram/canvasShared';
import { useDiagramLayout } from '../components/Diagram/useDiagramLayout';
import type { Diagram } from '../dsl/types';
import type { Analysis } from '../sim';
import { analysisOverlay } from '../sim/overlay';

/** The design under its load: read-only, in the editor's load colours. */
export default function BreakerCanvas({ diagram, analysis }: { diagram: Diagram; analysis: Analysis }) {
  const { nodes, edges, settled } = useDiagramLayout(diagram, { overlay: true });
  const overlay = useMemo(() => analysisOverlay(diagram, analysis), [diagram, analysis]);
  const drawnNodes = useMemo(() => withNodeLoads(nodes, overlay), [nodes, overlay]);
  const drawnEdges = useMemo(() => withEdgeLoads(edges, overlay), [edges, overlay]);
  return <DiagramCanvas nodes={drawnNodes} edges={drawnEdges} fitKey={String(settled)} still />;
}
