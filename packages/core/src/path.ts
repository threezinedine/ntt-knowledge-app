import type { Edge } from './schemas/edge.js';

type PathEdge = Pick<Edge, 'id' | 'fromId' | 'toId'>;

export interface PathStep<E extends PathEdge = Edge> {
  edge: E;
  /** The note this step arrives at. */
  nodeId: string;
  /** The link points the way the path goes (false: walked against its arrow). */
  forward: boolean;
}

/**
 * The fewest links from one note to another, walked either way (breadth-first);
 * null when no chain of links joins them. Among equally short paths it takes the
 * first by the order of `edges`, so the same graph gives the same path. Where
 * several links join two notes, one pointing the path's way is preferred.
 */
export function shortestPath<E extends PathEdge>(
  edges: readonly E[],
  fromId: string,
  toId: string,
): PathStep<E>[] | null {
  if (fromId === toId) return [];
  const steps = new Map<string, PathStep<E>[]>();
  const add = (at: string, step: PathStep<E>) => {
    const list = steps.get(at);
    if (list) list.push(step);
    else steps.set(at, [step]);
  };
  for (const edge of edges) {
    add(edge.fromId, { edge, nodeId: edge.toId, forward: true });
    add(edge.toId, { edge, nodeId: edge.fromId, forward: false });
  }
  /** Note → the note it was reached from. */
  const cameFrom = new Map<string, string | null>([[fromId, null]]);
  const queue = [fromId];
  for (let i = 0; i < queue.length && !cameFrom.has(toId); i++) {
    const at = queue[i] ?? '';
    for (const { nodeId } of steps.get(at) ?? []) {
      if (cameFrom.has(nodeId)) continue;
      cameFrom.set(nodeId, at);
      queue.push(nodeId);
    }
  }
  if (!cameFrom.has(toId)) return null;

  const path: PathStep<E>[] = [];
  let at = toId;
  let before = cameFrom.get(at) ?? null;
  while (before !== null) {
    const here = at;
    const between = (steps.get(before) ?? []).filter((s) => s.nodeId === here);
    const step = between.find((s) => s.forward) ?? between[0];
    if (step) path.push(step);
    at = before;
    before = cameFrom.get(at) ?? null;
  }
  return path.reverse();
}
