import { useReactFlow } from '@xyflow/react';
import { createContext, useContext, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { KmFlowEdge, KmFlowNode } from './flowMapping';
import type { Circle } from './graphGeometry';

export type EdgeEnd = 'source' | 'target';

/** Moves an end of a link to another node. */
export type MoveEdge = (id: string, end: EdgeEnd, nodeId: string) => void;
export interface EdgeMove {
  move: MoveEdge;
  /** A drag began: the view must hold still. */
  onStart: () => void;
}
/** Null where links can't be changed. */
export const EdgeMoveContext = createContext<EdgeMove | null>(null);

/** Dropping this close to a dot's rim still means the dot (px; at least as many flow units). */
const SNAP = 16;
/** A press that moved less than this (px) is a click on the link, not a drag. */
const DRAG_START = 4;

/** The dot at a point, the nearest if several; never `except`. */
export function dotAt(
  point: { x: number; y: number },
  dots: readonly { id: string; circle: Circle }[],
  except: string,
  snap = SNAP,
): string | null {
  let best: string | null = null;
  let bestGap = snap;
  for (const { id, circle } of dots) {
    if (id === except) continue;
    const gap = Math.hypot(point.x - circle.cx, point.y - circle.cy) - circle.r;
    if (gap <= bestGap) {
      best = id;
      bestGap = gap;
    }
  }
  return best;
}

export interface EndDrag {
  end: EdgeEnd;
  /** Where the loose end is: the pointer, or the dot it would land on. */
  at: Circle;
}

/**
 * Dragging a link's end onto another dot, by its grip or by the line itself. Let go anywhere else (or press
 * Escape) and the link is back where it was: nothing changes until the drop.
 */
export function useEndDrag(edgeId: string, ends: Record<EdgeEnd, string>) {
  const context = useContext(EdgeMoveContext);
  const flow = useReactFlow<KmFlowNode, KmFlowEdge>();
  const [drag, setDrag] = useState<EndDrag | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const start = (end: EdgeEnd) => (event: PointerEvent) => {
    if (!context || event.button !== 0) return;
    event.stopPropagation();
    const from = { x: event.clientX, y: event.clientY };
    const { pointerId } = event;
    const fixed = ends[end === 'source' ? 'target' : 'source'];
    let target: string | null = null;
    let moved = false;

    const follow = (e: globalThis.PointerEvent) => {
      const point = flow.screenToFlowPosition(
        { x: e.clientX, y: e.clientY },
        { snapToGrid: false },
      );
      // Positions are dot centres (the canvas' nodeOrigin).
      const dots = flow.getNodes().map((n) => ({
        id: n.id,
        circle: { cx: n.position.x, cy: n.position.y, r: n.data.radius },
      }));
      // Over the minimap, a panel or outside: not onto a dot hidden under it.
      const over = document.elementFromPoint(e.clientX, e.clientY);
      const onCanvas = over !== null && over.closest('.react-flow__pane') !== null;
      target = onCanvas ? dotAt(point, dots, fixed, SNAP / Math.min(1, flow.getZoom())) : null;
      const dot = dots.find((d) => d.id === target);
      setDrag({ end, at: dot?.circle ?? { cx: point.x, cy: point.y, r: 0 } });
    };
    const onMove = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (!moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_START) return;
      if (!moved) context.onStart();
      moved = true;
      follow(e);
    };
    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      stop.current = null;
      setDrag(null);
    };
    const onUp = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (moved) follow(e); // the dots may have moved under a still pointer
      finish();
      if (moved && target !== null && target !== ends[end]) context.move(edgeId, end, target);
    };
    const onCancel = (e: globalThis.PointerEvent) => {
      if (e.pointerId === pointerId) finish();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      finish();
    };
    stop.current?.();
    stop.current = finish;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
  };
  /** A press anywhere on the link: the end nearer to it comes along. */
  const startNearest = (grips: Record<EdgeEnd, [number, number]>) => (event: PointerEvent) => {
    if (event.shiftKey) return; // a box selection
    const { x, y } = flow.screenToFlowPosition(
      { x: event.clientX, y: event.clientY },
      { snapToGrid: false },
    );
    const away = ([gx, gy]: [number, number]) => Math.hypot(x - gx, y - gy);
    start(away(grips.source) < away(grips.target) ? 'source' : 'target')(event);
  };
  return { drag, start, startNearest, enabled: context !== null };
}
