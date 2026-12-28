import type { SyncState } from '@km/core';

/**
 * What the Sync panel puts forward for a state: the button drawn as the
 * primary one (`push` / `pull`), a check line (`upToDate`), an explainer with
 * neither button primary (`diverged`: either way overwrites one side), or
 * nothing (`null`: not connected, offline, or the hub refused).
 *
 * The phone (`pullOnly`) never pushes, so it only ever puts Pull forward.
 */
export type SyncRecommendation = 'push' | 'pull' | 'upToDate' | 'diverged';

export function recommendAction(state: SyncState, pullOnly: boolean): SyncRecommendation | null {
  switch (state) {
    case 'changes':
      return pullOnly ? null : 'push';
    case 'behind':
      return 'pull';
    case 'diverged':
      // The phone's copy is never edited, so it has nothing of its own to lose.
      return pullOnly ? 'pull' : 'diverged';
    case 'upToDate':
      return 'upToDate';
    case 'off':
    case 'offline':
    case 'error':
      return null;
  }
}
