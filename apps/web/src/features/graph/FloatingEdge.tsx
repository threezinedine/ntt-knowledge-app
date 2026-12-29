import {
  BaseEdge,
  EdgeLabelRenderer,
  useInternalNode,
  useViewportStore,
  type EdgeProps,
  type InternalNode,
} from '@xyflow/react';
import { createContext, useContext } from 'react';
import { EdgeNameEditor } from './EdgeNameEditor';
import { HUB_RING, ARROW_SIZE, type KmFlowEdge, type KmFlowNode } from './flowMapping';
import { useEndDrag } from './edgeMove';
import { edgeGeometry, type Circle } from './graphGeometry';
import { useGraphSettings } from './graphSettings';
import { edgeHighlight, useGraphHighlight } from './highlight';

/** Which link is being renamed on the canvas, and what to do with the result. */
export interface EdgeRename {
  editingId: string | null;
  commit: (id: string, name: string) => void;
  cancel: () => void;
}
export const EdgeRenameContext = createContext<EdgeRename>({
  editingId: null,
  commit: () => undefined,
  cancel: () => undefined,
});

/** Marker defined once by <GraphMarkers/>; React Flow's markers can't change colour per state. */
export const ACTIVE_ARROW_ID = 'km-arrow-active';

export function GraphMarkers() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        <marker
          id={ACTIVE_ARROW_ID}
          viewBox="-10 -10 20 20"
          markerWidth={ARROW_SIZE}
          markerHeight={ARROW_SIZE}
          orient="auto-start-reverse"
          refX="0"
          refY="0"
          markerUnits="userSpaceOnUse"
        >
          <polyline
            points="-5,-4 0,0 -5,4 -5,-4"
            fill="var(--graph-accent)"
            stroke="var(--graph-accent)"
            strokeLinejoin="round"
          />
        </marker>
      </defs>
    </svg>
  );
}

/** A dot on the canvas as a circle (centre, radius), for drawing lines between dots. */
export function toCircle(node: InternalNode<KmFlowNode>): Circle {
  const r = node.data.radius;
  // A highlighted dot's ring (.km-node--hub) is part of it: arrow heads land on the ring.
  const ring = node.data.hub === true ? HUB_RING : 0;
  const { x, y } = node.internals.positionAbsolute;
  return {
    cx: x + (node.measured.width ?? r * 2) / 2,
    cy: y + (node.measured.height ?? r * 2) / 2,
    r: r + ring,
  };
}

/**
 * Straight, center-to-center edge (Obsidian look) that keeps its arrow and
 * relation label. The label runs along the edge, lifted just off the line.
 */
export function FloatingEdge({
  id,
  source,
  target,
  label,
  markerEnd,
  selected,
  data,
}: EdgeProps<KmFlowEdge>) {
  const sourceNode = useInternalNode<KmFlowNode>(source);
  const targetNode = useInternalNode<KmFlowNode>(target);
  const graphHighlight = useGraphHighlight();
  const highlight = edgeHighlight(graphHighlight, id, source, target);
  const rename = useContext(EdgeRenameContext);
  const { showArrows, showLinkLabels, linkLabelOpacity } = useGraphSettings();
  const { drag, start, startNearest, enabled } = useEndDrag(id, { source, target });
  // In coarse steps: the links are redrawn on a few zoom levels, not on every tick.
  const gripScale = useViewportStore((s) =>
    Math.max(1, 2 ** (Math.round(-2 * Math.log2(s.transform[2])) / 2)),
  );
  if (!sourceNode || !targetNode) return null;

  const state = drag ? 'active' : highlight;
  const { path, labelX, labelY, labelAngle, grips } = edgeGeometry(
    drag?.end === 'source' ? drag.at : toCircle(sourceNode),
    drag?.end === 'target' ? drag.at : toCircle(targetNode),
    source === target,
    drag ? undefined : data?.lane,
    gripScale,
  );

  const editing = rename.editingId === id;
  const name = data?.name ?? (typeof label === 'string' ? label : '');

  return (
    <g onPointerDown={enabled && grips && !editing ? startNearest(grips) : undefined}>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={
          !showArrows
            ? undefined
            : state === 'active' || selected
              ? `url(#${ACTIVE_ARROW_ID})`
              : markerEnd
        }
        className={`km-edge km-edge--${state}${selected ? ' is-selected' : ''}`}
      />
      {enabled &&
        grips &&
        (['source', 'target'] as const).map((end) => (
          <circle
            key={end}
            className={`km-edge-grip${drag?.end === end ? ' is-dragging' : ''}${state === 'active' && !graphHighlight.path ? ' is-shown' : ''}`}
            data-end={end}
            cx={grips[end][0]}
            cy={grips[end][1]}
            r={Math.min(5 * gripScale, grips.reach)}
            strokeWidth={2 * Math.max(0, grips.reach - 5 * gripScale)}
            onPointerDown={start(end)}
          />
        ))}
      {/* Hidden labels still show on the hovered or selected link. */}
      {!editing && name && (showLinkLabels || state === 'active' || selected) && (
        <text
          className="react-flow__edge-text"
          x={labelX}
          y={labelY}
          dy={-5}
          textAnchor="middle"
          transform={`rotate(${String(labelAngle)} ${String(labelX)} ${String(labelY)})`}
          style={{
            opacity:
              state === 'dim'
                ? Math.min(0.15, linkLabelOpacity)
                : state === 'active' || selected
                  ? 1
                  : linkLabelOpacity,
          }}
        >
          {name}
        </text>
      )}
      {editing && (
        <EdgeLabelRenderer>
          <div
            className="edge-rename nodrag nopan"
            style={{
              transform: `translate(-50%, -50%) translate(${String(labelX)}px, ${String(labelY)}px)`,
            }}
          >
            <EdgeNameEditor
              initial={name}
              onCommit={(next) => {
                rename.commit(id, next);
              }}
              onCancel={rename.cancel}
            />
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}
