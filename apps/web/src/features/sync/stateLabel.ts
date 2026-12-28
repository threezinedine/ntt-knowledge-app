import { syncState, type SyncState, type SyncStatus } from '@km/core';
import type { I18n } from '../../i18n/context';

/** The version a state is about: the hub's when it is ahead, else this device's. */
export function versionOf(status: SyncStatus, state: SyncState): number | null {
  if (!status.connected) return null;
  if (state === 'behind' || state === 'diverged') return status.hub?.version ?? null;
  return status.synced?.version ?? null;
}

/** Where this device stands against the hub, in words (the title bar, the Server screen). */
export function describeSync(
  t: I18n['t'],
  status: SyncStatus,
): { state: SyncState; version: number | null; label: string } {
  const state = syncState(status);
  const version = versionOf(status, state);
  const label =
    state === 'changes' && version === null
      ? t('sync.state.changesNew')
      : t(`sync.state.${state}`, { version: version ?? '' });
  return { state, version, label };
}
