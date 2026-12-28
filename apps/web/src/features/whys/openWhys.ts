/**
 * Router state a node page understands: `openWhys` opens its 5 Whys dialog
 * on arrival (the review's "Start 5 Whys"). Editable node pages only.
 */
export interface NodePageState {
  openWhys?: boolean;
}

export function wantsWhys(state: unknown): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    (state as Record<string, unknown>).openWhys === true
  );
}
