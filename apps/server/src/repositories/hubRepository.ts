import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { SNAPSHOT_FORMAT, type HubVersion, type HubVersionInfo } from '@km/core';
import { transaction, type RepoContext } from '@km/engine';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/** A snapshot's canonical JSON as the hub stores it (off the event loop: snapshots can be big). */
export const compressSnapshot = (json: string): Promise<Buffer> => gzipAsync(json);

interface VersionRow {
  version: number;
  hash: string;
  created_at: number;
  device_name: string;
}

const toVersion = (row: VersionRow): HubVersion => ({
  version: row.version,
  hash: row.hash,
  createdAt: row.created_at,
  deviceName: row.device_name,
});

/** The hub can't tell devices apart (no sign-in): every version's device_id is this. */
const DEVICE_ID = 'device';

export type HubRepository = ReturnType<typeof createHubRepository>;

/** The hub's side of sync: the numbered versions. */
export function createHubRepository({ db, now }: RepoContext) {
  const VERSION_COLUMNS = 'version, hash, created_at, device_name';
  const selectHead = db.prepare(
    `SELECT ${VERSION_COLUMNS} FROM hub_versions ORDER BY version DESC LIMIT 1`,
  );
  const selectAll = db.prepare(
    `SELECT ${VERSION_COLUMNS}, size_bytes FROM hub_versions ORDER BY version DESC`,
  );
  const selectSnapshot = db.prepare(
    `SELECT ${VERSION_COLUMNS}, snapshot FROM hub_versions WHERE version = ?`,
  );
  const insertVersion = db.prepare(
    `INSERT INTO hub_versions
       (version, hash, base_version, device_id, device_name, format, size_bytes, snapshot, created_at)
     VALUES (:version, :hash, :base_version, :device_id, :device_name, :format, :size, :snapshot, :ts)`,
  );
  const prune = db.prepare('DELETE FROM hub_versions WHERE version <= ?');

  function head(): HubVersion | null {
    const row = selectHead.get() as VersionRow | undefined;
    return row ? toVersion(row) : null;
  }

  /** A version's stored (gzipped) snapshot, as it is in the database. */
  function stored(version: number): { head: HubVersion; gzipped: Uint8Array } | null {
    const row = selectSnapshot.get(version) as (VersionRow & { snapshot: Uint8Array }) | undefined;
    return row ? { head: toVersion(row), gzipped: row.snapshot } : null;
  }

  return {
    head,
    stored,

    /** Every kept version, newest first, without the snapshots. */
    versions(): HubVersionInfo[] {
      return (selectAll.all() as unknown as (VersionRow & { size_bytes: number })[]).map((row) => ({
        ...toVersion(row),
        sizeBytes: row.size_bytes,
      }));
    },

    /** A version and its snapshot's canonical JSON (the newest when `version` is left out). */
    async snapshot(version?: number): Promise<{ head: HubVersion; json: string } | null> {
      const n = version ?? head()?.version;
      const found = n === undefined ? null : stored(n);
      if (!found) return null;
      return { head: found.head, json: (await gunzipAsync(found.gzipped)).toString('utf8') };
    },

    /**
     * Adds the next version. Keeps the newest `keep`; older ones are dropped.
     * The caller checked the push against the head in the same synchronous
     * stretch (node:sqlite, no await in between): keep this free of awaits,
     * so compress first (compressSnapshot).
     */
    add(
      input: {
        hash: string;
        json: string;
        gzipped: Uint8Array;
        baseVersion: number | null;
        deviceName: string;
      },
      keep: number,
    ): HubVersion {
      return transaction(db, () => {
        const version = (head()?.version ?? 0) + 1;
        const ts = now();
        insertVersion.run({
          version,
          hash: input.hash,
          base_version: input.baseVersion,
          device_id: DEVICE_ID,
          device_name: input.deviceName,
          format: SNAPSHOT_FORMAT,
          size: Buffer.byteLength(input.json),
          snapshot: input.gzipped,
          ts,
        });
        prune.run(version - keep);
        return { version, hash: input.hash, createdAt: ts, deviceName: input.deviceName };
      });
    },
  };
}
