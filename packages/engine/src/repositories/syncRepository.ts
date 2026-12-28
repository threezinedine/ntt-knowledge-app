import type { HubVersion } from '@km/core';
import type { RepoContext } from './context.js';

/** This device's link to a hub (the `sync_state` row), if any. */
export interface SyncLink {
  hubUrl: string;
  deviceName: string;
  /** The version last pushed or pulled. */
  synced: HubVersion | null;
}

interface StateRow {
  hub_url: string;
  device_name: string;
  version: number | null;
  hash: string | null;
  version_created_at: number | null;
  version_device: string | null;
}

export type SyncRepository = ReturnType<typeof createSyncRepository>;

export function createSyncRepository({ db, now }: RepoContext) {
  const select = db.prepare(
    `SELECT hub_url, device_name, version, hash, version_created_at, version_device
       FROM sync_state WHERE id = 1`,
  );
  // `token` is a leftover of device pairing (NOT NULL, so always written blank).
  const insert = db.prepare(
    `INSERT INTO sync_state (id, hub_url, device_name, token, updated_at)
     VALUES (1, :hub_url, :device_name, '', :ts)`,
  );
  const updateHub = db.prepare(
    `UPDATE sync_state SET hub_url = :hub_url, device_name = :device_name, updated_at = :ts
      WHERE id = 1`,
  );
  const setSynced = db.prepare(
    `UPDATE sync_state SET version = :version, hash = :hash, version_created_at = :created_at,
       version_device = :device, updated_at = :ts WHERE id = 1`,
  );
  // Device-local, not synced data: a link is simply removed.
  const remove = db.prepare('DELETE FROM sync_state');

  return {
    get(): SyncLink | undefined {
      const row = select.get() as StateRow | undefined;
      if (!row) return undefined;
      const synced =
        row.version !== null && row.hash !== null
          ? {
              version: row.version,
              hash: row.hash,
              createdAt: row.version_created_at ?? 0,
              deviceName: row.version_device ?? '',
            }
          : null;
      return { hubUrl: row.hub_url, deviceName: row.device_name, synced };
    },

    /** A new link starts with nothing synced. */
    connect(hubUrl: string, deviceName: string): void {
      insert.run({ hub_url: hubUrl, device_name: deviceName, ts: now() });
    },

    /**
     * Another address (or name) for the link: what was last synced stays. A
     * different hub then refuses a push (its head won't match), so nothing is
     * overwritten without asking.
     */
    setHubUrl(hubUrl: string, deviceName: string): void {
      updateHub.run({ hub_url: hubUrl, device_name: deviceName, ts: now() });
    },

    markSynced(version: HubVersion): void {
      setSynced.run({
        version: version.version,
        hash: version.hash,
        created_at: version.createdAt,
        device: version.deviceName,
        ts: now(),
      });
    },

    disconnect(): void {
      remove.run();
    },
  };
}
