import { displayTitle } from '@km/core';
import type { Edge, NodeSummary, Position, WikilinkPair } from '@km/core';
import { MarkerType, type Edge as FlowEdge, type Node as FlowNode } from '@xyflow/react';
import {
  DEFAULT_NODE_COLOR,
  DEFAULT_SIZES,
  degreeRange,
  PARALLEL_EDGE_SPACING,
  radiusForDegree,
  type EdgeLane,
  type RadiusSizes,
} from './graphGeometry';
import { slices, type TagColoringResult } from './tagColoring';

export interface KmNodeData extends Record<string, unknown> {
  label: string;
  radius: number;
  /** How many links touch it (a self-loop counts twice), for its accessible name. */
  links: number;
  color: string;
  /** One of the best-linked dots: drawn so it stands out. */
  hub?: boolean;
  /** Its tags' colours as slices (a CSS image), when it has several. */
  slices?: string;
}

export type KmFlowNode = FlowNode<KmNodeData, 'circle'>;
/**
 * A link on the canvas: `floating` = a real link (an edge), `wikilink` = a
 * [[wikilink]] in a note's text, drawn only (see toWikilinkEdges).
 */
export type KmFlowEdge = FlowEdge<{ name: string; lane: EdgeLane }, 'floating' | 'wikilink'>;

/** Wikilink lines' ids, apart from real links' (UUIDs). */
export const WIKILINK_EDGE_PREFIX = 'wikilink:';

/**
 * [[Wikilinks]] between dots on the canvas, one line per pair whatever the
 * direction, none where a real link already joins the two. Not selectable
 * or deletable, and kept out of the forces and the dot sizes by the caller.
 */
export function toWikilinkEdges(
  pairs: readonly WikilinkPair[],
  realEdges: readonly Edge[],
  nodeIds: ReadonlySet<string>,
): KmFlowEdge[] {
  const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const linked = new Set(realEdges.map((e) => pairKey(e.fromId, e.toId)));
  const seen = new Set<string>();
  const out: KmFlowEdge[] = [];
  for (const { fromId, toId } of pairs) {
    const key = pairKey(fromId, toId);
    if (seen.has(key) || linked.has(key) || !nodeIds.has(fromId) || !nodeIds.has(toId)) continue;
    seen.add(key);
    out.push({
      id: WIKILINK_EDGE_PREFIX + key,
      type: 'wikilink',
      source: fromId,
      target: toId,
      selectable: false,
      deletable: false,
      focusable: false,
      data: { name: '', lane: { offset: 0, loopIndex: 0 } },
    });
  }
  return out;
}

/** The `count` best-linked dots (ties by id). One link alone doesn't make a centre. */
export function pickHubs(
  ids: readonly string[],
  degree: ReadonlyMap<string, number>,
  count: number,
): ReadonlySet<string> {
  const links = (id: string) => degree.get(id) ?? 0;
  return new Set(
    ids
      .filter((id) => links(id) > 1)
      .sort((a, b) => links(b) - links(a) || (a < b ? -1 : 1))
      .slice(0, count),
  );
}

const GRID_COLUMNS = 6;
const GRID_GAP_X = 160;
const GRID_GAP_Y = 120;
/** The arrow head's colour: React Flow puts it in the marker's inline style, where var() works. */
export const EDGE_COLOR = 'var(--graph-line)';
/** How far a highlighted dot's ring reaches past its rim (styles.css .km-node--hub). */
export const HUB_RING = 6;
/** Arrow head size in px (about what 14 stroke-widths of the default 1.2px line were). */
export const ARROW_SIZE = 17;

/** Deterministic fallback for nodes that were never placed on the canvas. */
export function fallbackPosition(index: number): Position {
  return {
    x: (index % GRID_COLUMNS) * GRID_GAP_X,
    y: Math.floor(index / GRID_COLUMNS) * GRID_GAP_Y,
  };
}

/** Number of edge endpoints per node; a self-loop counts twice, like in graph theory. */
export function degrees(edges: readonly Edge[]): Map<string, number> {
  const degree = new Map<string, number>();
  for (const { fromId, toId } of edges) {
    degree.set(fromId, (degree.get(fromId) ?? 0) + 1);
    degree.set(toId, (degree.get(toId) ?? 0) + 1);
  }
  return degree;
}

/**
 * Maps server summaries to React Flow nodes, keeping client-only state
 * (selection) from the previous render so refetches don't drop it.
 */
export function toFlowNodes(
  nodes: readonly NodeSummary[],
  edges: readonly Edge[],
  previous: readonly KmFlowNode[],
  sizes: RadiusSizes = DEFAULT_SIZES,
  /** Dots on the canvas stay where they are (the forces place them, not the server). */
  keepPositions = false,
  /** The graph's tag colours: replace the grey where they reach. */
  tagColors?: TagColoringResult,
  /**
   * The dot's accessible name ("Rust, links: 3"), set on React Flow's
   * focusable node wrapper.
   */
  ariaLabelOf?: (data: KmNodeData) => string,
  /** How many of the best-linked dots stand out. */
  hubCount = 0,
): KmFlowNode[] {
  const prevById = new Map(previous.map((n) => [n.id, n]));
  const degree = degrees(edges);
  const range = degreeRange(degree);
  const hubs = pickHubs(
    nodes.map((n) => n.id),
    degree,
    hubCount,
  );
  let unplaced = 0;
  return nodes.map((node): KmFlowNode => {
    const prev = prevById.get(node.id);
    // A refetch landing mid-drag must not yank the node back to its old spot.
    const dragging = prev?.dragging === true;
    const stay = prev !== undefined && (dragging || keepPositions);
    const colors = tagColors?.get(node.id) ?? [];
    const sliced = slices(colors);
    const data: KmNodeData = {
      label: displayTitle(node),
      radius: radiusForDegree(degree.get(node.id) ?? 0, range, sizes),
      links: degree.get(node.id) ?? 0,
      color: colors[0] ?? DEFAULT_NODE_COLOR,
      ...(hubs.has(node.id) ? { hub: true } : {}),
      ...(sliced === null ? {} : { slices: sliced }),
    };
    return {
      id: node.id,
      type: 'circle' as const,
      position: stay ? prev.position : (node.position ?? fallbackPosition(unplaced++)),
      dragging,
      data,
      selected: prev?.selected ?? false,
      // Without its measured size React Flow hides a dot until it is measured
      // again: the whole graph, links too, blinked on every refetch.
      ...(prev?.measured ? { measured: prev.measured } : {}),
      ...(ariaLabelOf ? { ariaLabel: ariaLabelOf(data) } : {}),
    };
  });
}

/**
 * Spreads edges that share the same pair of nodes into lanes so labels and
 * hit areas don't stack. Offsets are expressed in the pair's canonical
 * direction (lower id → higher id) so A→B and B→A bend to opposite sides.
 */
export function edgeLanes(edges: readonly Edge[]): Map<string, EdgeLane> {
  const groups = new Map<string, Edge[]>();
  for (const edge of edges) {
    const key =
      edge.fromId === edge.toId ? `loop:${edge.fromId}` : [edge.fromId, edge.toId].sort().join('|');
    const group = groups.get(key) ?? [];
    group.push(edge);
    groups.set(key, group);
  }

  const lanes = new Map<string, EdgeLane>();
  for (const group of groups.values()) {
    group.sort((a, b) => (a.id < b.id ? -1 : 1));
    group.forEach((edge, i) => {
      if (edge.fromId === edge.toId) {
        lanes.set(edge.id, { offset: 0, loopIndex: i });
        return;
      }
      const centred = (i - (group.length - 1) / 2) * PARALLEL_EDGE_SPACING;
      const canonical = edge.fromId < edge.toId;
      lanes.set(edge.id, { offset: canonical ? centred : -centred, loopIndex: 0 });
    });
  }
  return lanes;
}

export function toFlowEdges(edges: readonly Edge[], previous: readonly KmFlowEdge[]): KmFlowEdge[] {
  const prevById = new Map(previous.map((e) => [e.id, e]));
  const lanes = edgeLanes(edges);
  return edges.map((edge) => ({
    id: edge.id,
    type: 'floating',
    source: edge.fromId,
    target: edge.toId,
    label: edge.name,
    data: { name: edge.name, lane: lanes.get(edge.id) ?? { offset: 0, loopIndex: 0 } },
    // Fixed size in px: in stroke-width units, a thick line (graph settings) got huge arrows.
    markerEnd: {
      type: MarkerType.ArrowClosed,
      width: ARROW_SIZE,
      height: ARROW_SIZE,
      markerUnits: 'userSpaceOnUse',
      color: EDGE_COLOR,
    },
    selected: prevById.get(edge.id)?.selected ?? false,
  }));
}
