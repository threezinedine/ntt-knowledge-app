import type { Viewport } from '@xyflow/react';

/**
 * Where the main graph's view was (pan and zoom), kept for this tab only
 * (sessionStorage): coming back from a node page shows the graph as it was
 * left. Only the view; auto layout's dots are remembered in layoutMemory.ts.
 */
const KEY = 'km.graph.viewport';
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 4;

/** A stored viewport, or null when there is none or it is unusable. */
export function parseViewport(raw: string | null): Viewport | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, zoom } = value as Record<string, unknown>;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof zoom !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom) || zoom <= 0) {
    return null;
  }
  return { x, y, zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) };
}

export function readViewport(): Viewport | null {
  try {
    return parseViewport(sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function writeViewport(viewport: Viewport): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(viewport));
  } catch {
    // Storage full or blocked: the graph just fits itself next time.
  }
}
