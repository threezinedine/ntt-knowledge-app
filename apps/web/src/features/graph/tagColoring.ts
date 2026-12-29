import type { Edge } from '@km/core';
import { mixColors, tint } from '../tags/colors';

/**
 * Colours the graph by tags: a dot shows the colours of its own tags, one slice
 * each. A dot without a coloured tag takes a paler blend from the coloured ones
 * around it: nearer ones count more, and it fades with each step away. Dots
 * nothing reaches keep their usual colour.
 */
export interface TagColoringInput {
  nodeIds: readonly string[];
  edges: readonly Edge[];
  /** Node id → its tags' colours (already resolved, uncoloured tags left out). */
  tagColors: ReadonlyMap<string, readonly string[]>;
  /** Strength left after each step away (0–1). */
  fade: number;
  /** How many steps away a colour still reaches. */
  reach: number;
}

/** Node id → its colours: its tags' (one or more), or the one it takes from its neighbours. */
export type TagColoringResult = ReadonlyMap<string, readonly string[]>;

export function tagColoring(input: TagColoringInput): TagColoringResult {
  const neighbours = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    const list = neighbours.get(a);
    if (list) list.push(b);
    else neighbours.set(a, [b]);
  };
  for (const { fromId, toId } of input.edges) {
    if (fromId === toId) continue;
    link(fromId, toId);
    link(toId, fromId);
  }

  const out = new Map<string, readonly string[]>();
  for (const id of input.nodeIds) {
    const own = [...new Set(input.tagColors.get(id) ?? [])];
    if (own.length > 0) {
      out.set(id, own);
      continue;
    }
    // Outwards from the uncoloured dot, ring by ring.
    const parts: { color: string; weight: number }[] = [];
    const seen = new Set([id]);
    let ring = [id];
    let nearest = 0; // strength of the first ring with a colour in it
    for (let step = 1; step <= input.reach && ring.length > 0; step++) {
      const weight = input.fade ** step;
      const next: string[] = [];
      for (const at of ring) {
        for (const n of neighbours.get(at) ?? []) {
          if (seen.has(n)) continue;
          seen.add(n);
          next.push(n);
          const colors = new Set(input.tagColors.get(n) ?? []);
          for (const color of colors) parts.push({ color, weight: weight / colors.size });
          if (colors.size > 0 && nearest === 0) nearest = weight;
        }
      }
      ring = next;
    }
    const blended = mixColors(parts);
    if (blended !== null) out.set(id, [tint(blended, nearest)]);
  }
  return out;
}

/** Equal slices of a dot, from the top, clockwise; null for one colour (no slices). */
export function slices(colors: readonly string[]): string | null {
  if (colors.length < 2) return null;
  const at = (i: number) => `${String(Math.round((i * 3600) / colors.length) / 10)}deg`;
  const stops = colors.map((c, i) => `${c} ${at(i)} ${at(i + 1)}`);
  return `conic-gradient(${stops.join(', ')})`;
}
