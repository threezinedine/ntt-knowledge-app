import type { Position } from '@km/core';

/**
 * Where auto layout left the main graph's dots, kept on this device only
 * (localStorage, never synced): the graph opens as it was instead of arranging
 * itself all over again, which a phone draws slowly.
 */
const KEY = 'km.graph.layout';
/** Part of every key: raise it when the forces themselves change, so old layouts are redone. */
const FORCES_VERSION = 1;

export interface SavedLayout {
  /** What the dots had settled for (`layoutKey`); null when they were still moving. */
  key: string | null;
  at: ReadonlyMap<string, Position>;
}

/** A short key for the same dots (ids and sizes), links and forces, in any order. */
export function layoutKey(
  nodes: readonly { id: string; radius: number }[],
  edges: readonly { source: string; target: string }[],
  forces: readonly number[],
): string {
  const text = [
    nodes.map((n) => `${n.id}:${String(n.radius)}`).sort(),
    edges.map((e) => `${e.source}>${e.target}`).sort(),
    [FORCES_VERSION, ...forces],
  ]
    .map((part) => part.join('|'))
    .join('#');
  // FNV-1a, twice with different starts: a clash only means one layout kept too long.
  let a = 0x811c9dc5;
  let b = 0x1234567;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

/** A stored layout, or null when there is none or it is unusable. */
export function parseLayout(raw: string | null): SavedLayout | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { key, at } = value as Record<string, unknown>;
  if (typeof at !== 'object' || at === null) return null;
  const places = new Map<string, Position>();
  for (const [id, place] of Object.entries(at)) {
    if (!Array.isArray(place)) continue;
    const [x, y] = place as unknown[];
    if (typeof x === 'number' && typeof y === 'number') places.set(id, { x, y });
  }
  return { key: typeof key === 'string' ? key : null, at: places };
}

export function readLayout(): SavedLayout | null {
  try {
    return parseLayout(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function writeLayout({ key, at }: SavedLayout): void {
  const round = (v: number) => Math.round(v * 10) / 10;
  const places = Object.fromEntries([...at].map(([id, p]) => [id, [round(p.x), round(p.y)]]));
  try {
    localStorage.setItem(KEY, JSON.stringify({ key, at: places }));
  } catch {
    // Storage full or blocked: the graph arranges itself again next time.
  }
}
