import type { RestoreInput, UpdateEdgeInput } from '@km/core';

/** What brings it back: restoring what was deleted, or a moved link's old end. */
export type UndoStep = { what: RestoreInput } | { move: { id: string; patch: UpdateEdgeInput } };
/** One change that can be taken back, with the name to show for it. */
export type UndoItem = UndoStep & { name: string };

/** This tab's deletes and link moves, newest last. Not kept over a reload. */
let stack: readonly UndoItem[] = [];
const listeners = new Set<() => void>();
const MAX = 50;

function set(next: readonly UndoItem[]): void {
  stack = next;
  for (const listener of listeners) listener();
}

export function pushUndo(item: UndoItem): void {
  set([...stack, item].slice(-MAX));
}

/** Back after an undo that failed: behind the others, so it doesn't block them. */
export function returnUndo(item: UndoItem): void {
  set([item, ...stack]);
}

/** Takes one out (the newest by default), so it is undone once; undefined if it isn't there. */
export function takeUndo(item = stack.at(-1)): UndoItem | undefined {
  if (!item || !stack.includes(item)) return undefined;
  set(stack.filter((x) => x !== item));
  return item;
}

export const canUndo = (): boolean => stack.length > 0;

export function subscribeUndo(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
