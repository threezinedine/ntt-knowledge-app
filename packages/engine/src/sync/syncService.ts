import {
  aiReviewListSchema,
  SNAPSHOT_FORMAT,
  snapshotSchema,
  type ApiErrorReason,
  type AiReviewAnswer,
  type DeviceAiReviews,
  type HubVersion,
  type HubVersionInfo,
  type HubVersionList,
  type Snapshot,
  type SyncConnectInput,
  type SyncExportResult,
  type SyncProbeResult,
  type SyncStatus,
} from '@km/core';
import { transaction, type Database } from '../database.js';
import { AppError, ConflictError, ForbiddenError } from '../errors.js';
import type { Repositories } from '../repositories/index.js';
import {
  canonicalSnapshotJson,
  isEmptySnapshot,
  readSnapshot,
  replaceWithSnapshot,
  snapshotFingerprint,
  snapshotHash,
  unreadableRow,
} from '../repositories/snapshotRepository.js';
import type { SyncLink } from '../repositories/syncRepository.js';
import { HubClient, hubError, type FetchLike } from './hubClient.js';

export interface SyncServiceOptions {
  db: Database;
  repos: Repositories;
  fetch: FetchLike;
  /** The name offered for this device when connecting (e.g. "Chrome on Windows"). */
  suggestedName: string;
  /**
   * The phone app: it may pull, never push, and its copy is never edited, so
   * it never has changes of its own (a pull never asks first). Enforced here,
   * on the device: the hub can't tell devices apart.
   */
  pullOnly?: boolean;
}

/** The reasons a probe reports; anything else from the hub reads as "not a hub". */
const PROBE_REASONS: ReadonlySet<ApiErrorReason> = new Set([
  'HUB_UNREACHABLE',
  'HUB_HOST_REFUSED',
  'HUB_NOT_ENABLED',
  'HUB_INCOMPATIBLE',
  'HUB_DENIED',
  'HUB_FUNNEL',
  'HUB_ERROR',
]);

/** The hub is off or unwell (a proxy may answer for it): what was last fetched will do. */
const OUT_OF_REACH: ReadonlySet<ApiErrorReason | undefined> = new Set([
  'HUB_UNREACHABLE',
  'HUB_NOT_ENABLED',
  'HUB_ERROR',
]);

/** A version's identity, without the extras a list adds (its size). */
const toVersion = ({ version, hash, createdAt, deviceName }: HubVersion): HubVersion => ({
  version,
  hash,
  createdAt,
  deviceName,
});

/** The same address, however its host is capitalised or its default port written. */
const sameAddress = (a: string, b: string): boolean => new URL(a).href === new URL(b).href;

/** The hub's head: its highest version number, whatever order the list came in. */
export function newestVersion(kept: readonly HubVersionInfo[]): HubVersionInfo | undefined {
  return kept.reduce<HubVersionInfo | undefined>(
    (best, v) => (best === undefined || v.version > best.version ? v : best),
    undefined,
  );
}

/**
 * This device's side of sync (see @km/core sync.ts): link to a hub, push
 * this device's data as the hub's newest version, or pull the newest version
 * over this device's data. Both refuse to overwrite silently: the caller
 * passes `force` once the user has confirmed.
 */
export function createSyncService({
  db,
  repos,
  fetch,
  suggestedName,
  pullOnly = false,
}: SyncServiceOptions) {
  const client = (link: SyncLink) => new HubClient(link.hubUrl, fetch);

  const requireLink = (): SyncLink => {
    const link = repos.sync.get();
    if (!link)
      throw new ConflictError('SYNC_NOT_CONNECTED', 'This device is not connected to a hub');
    return link;
  };

  const isChanged = (link: SyncLink, hash: string, empty: boolean) => {
    if (pullOnly) return false; // its copy is only ever replaced by pulls
    return link.synced === null ? !empty : link.synced.hash !== hash;
  };

  // The status poll (every minute, per tab) mustn't re-read the whole graph.
  let hashCache: { fingerprint: string; hash: string; empty: boolean } | null = null;

  /** This device's data now, and whether it differs from what was last synced. */
  const local = (link: SyncLink) => {
    const snapshot = readSnapshot(db);
    const hash = snapshotHash(canonicalSnapshotJson(snapshot));
    const empty = isEmptySnapshot(snapshot);
    hashCache = { fingerprint: snapshotFingerprint(db), hash, empty };
    return { snapshot, hash, changed: isChanged(link, hash, empty) };
  };

  const localHash = (): { hash: string; empty: boolean } => {
    const fingerprint = snapshotFingerprint(db);
    if (hashCache?.fingerprint !== fingerprint) {
      const snapshot = readSnapshot(db);
      hashCache = {
        fingerprint,
        hash: snapshotHash(canonicalSnapshotJson(snapshot)),
        empty: isEmptySnapshot(snapshot),
      };
    }
    return hashCache;
  };

  /**
   * This device's data is exactly the hub's newest version: that is in sync,
   * whatever was last recorded (never synced, a push whose answer was lost,
   * another device pushed the same data). So GET /api/sync/status may write,
   * even on a read-only device: only this device's own sync_state, never
   * the graph.
   */
  const adoptIfSame = (link: SyncLink, hub: HubVersion | null, hash: string): SyncLink => {
    if (hub === null || hub.hash !== hash) return link;
    if (link.synced?.version === hub.version && link.synced.hash === hub.hash) return link;
    repos.sync.markSynced(hub);
    return { ...link, synced: hub };
  };

  const statusOf = (
    link: SyncLink,
    localChanged: boolean,
    hub: HubVersion | null,
    problem: ApiErrorReason | null,
  ): SyncStatus => ({
    connected: true,
    hubUrl: link.hubUrl,
    deviceName: link.deviceName,
    synced: link.synced,
    localChanged,
    problem,
    hub,
  });

  async function status(): Promise<SyncStatus> {
    const link = repos.sync.get();
    if (!link) return { connected: false, suggestedName };
    let head: HubVersion | null;
    try {
      head = await client(link).head();
    } catch (error) {
      // Hub trouble is a state to show, never a failed status (the title bar needs one).
      if (!(error instanceof AppError)) throw error;
      const now = repos.sync.get();
      if (!now) return { connected: false, suggestedName };
      const { hash, empty } = localHash();
      return statusOf(now, isChanged(now, hash, empty), null, error.reason ?? 'HUB_ERROR');
    }
    // Read after the await: what this device has now, not before the hub answered
    // (a push or a new address may have come in between).
    const now = repos.sync.get();
    if (!now) return { connected: false, suggestedName };
    if (now.hubUrl !== link.hubUrl) return status();
    // Synced meanwhile, and this answer is from before that.
    const { synced } = now;
    if (
      synced !== null &&
      synced.version !== link.synced?.version &&
      (head === null || head.version < synced.version)
    ) {
      head = synced;
    }
    const { hash, empty } = localHash();
    const current = adoptIfSame(now, head, hash);
    return statusOf(current, isChanged(current, hash, empty), head, null);
  }

  /** Keeps the hub's level table, so EXP here counts like everywhere else (best effort). */
  const saveHubConfig = async (link: SyncLink) => {
    try {
      const { levelConfig } = await client(link).config();
      repos.settings.set('levelConfig', JSON.stringify(levelConfig));
    } catch {
      // Offline or an older hub: the last saved table (or the default) stays.
    }
  };

  /**
   * Is there a hub this version can sync with at `hubUrl`? Asks for its head
   * and its config; saves nothing. Errors keep the hub client's reasons (one
   * of PROBE_REASONS); any other failure reads as "not a hub".
   */
  async function check(hubUrl: string) {
    const hub = new HubClient(hubUrl, fetch);
    try {
      const head = await hub.head();
      const config = await hub.config();
      return { head, config };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (error.reason !== undefined && PROBE_REASONS.has(error.reason)) throw error;
      throw new AppError(502, 'BAD_GATEWAY', error.message, undefined, 'HUB_NOT_ENABLED');
    }
  }

  async function probe(hubUrl: string): Promise<SyncProbeResult> {
    const { head } = await check(hubUrl);
    return { head };
  }

  async function connect(input: SyncConnectInput): Promise<SyncStatus> {
    const { config } = await check(input.hubUrl);
    const old = repos.sync.get();
    // Kept reviews are the old hub's: not to be shown as this one's.
    if (!old || !sameAddress(old.hubUrl, input.hubUrl)) repos.settings.set('aiReviews', 'null');
    // Another address keeps what was last synced (see syncRepository.setHubUrl).
    if (old) repos.sync.setHubUrl(input.hubUrl, input.deviceName);
    else repos.sync.connect(input.hubUrl, input.deviceName);
    repos.settings.set('levelConfig', JSON.stringify(config.levelConfig));
    return status();
  }

  async function push(force: boolean): Promise<SyncStatus> {
    if (pullOnly) throw new ForbiddenError('READ_ONLY', 'This device can only pull');
    const link = requireLink();
    // A push publishes the titles as they are: links to a note renamed but not
    // left yet follow now, or every other device would get them dead.
    repos.wikilinks.syncPending();
    const { snapshot, hash } = local(link);
    const version = await client(link).push({
      baseVersion: link.synced?.version ?? null,
      baseHash: link.synced?.hash ?? null,
      force,
      snapshot,
      deviceName: link.deviceName,
    });
    // The hub hashes the same canonical JSON; a mismatch means a bug, not a race.
    if (version.hash !== hash) {
      throw new AppError(502, 'BAD_GATEWAY', 'The hub stored different data than was sent');
    }
    repos.sync.markSynced(version);
    // Read again: an edit may have landed while the hub answered (another tab).
    const now = localHash();
    const after = requireLink();
    return statusOf(after, isChanged(after, now.hash, now.empty), version, null);
  }

  /**
   * Is the hub at `hubUrl` (newest version `head`) the one this device is
   * linked to? One hub has several addresses (its ts.net name, its Tailscale
   * IP), so their newest versions are compared too. When the linked address
   * doesn't answer this can't be told (the old host may be gone): it counts as
   * another hub, so the user is asked as usual.
   */
  async function isLinkedHub(link: SyncLink, hubUrl: string, head: HubVersion): Promise<boolean> {
    if (sameAddress(link.hubUrl, hubUrl)) return true;
    try {
      const mine = await client(link).head();
      return (
        mine?.version === head.version &&
        mine.hash === head.hash &&
        mine.createdAt === head.createdAt
      );
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return false;
    }
  }

  /**
   * Sends this device's copy to another hub (moving to a new server). Allowed
   * on the phone too: it changes neither the copy nor the link. Refused for
   * the hub this device is linked to, unless that one is empty: an old copy
   * must not become its newest version this way (that is what push is for).
   */
  async function exportTo(
    hubUrl: string,
    over: Pick<HubVersion, 'version' | 'hash'> | null,
  ): Promise<SyncExportResult> {
    const snapshot = readSnapshot(db);
    if (isEmptySnapshot(snapshot)) {
      throw new ConflictError('EXPORT_EMPTY', 'This device has no data to send');
    }
    const hash = snapshotHash(canonicalSnapshotJson(snapshot));
    const { head } = await check(hubUrl);
    if (head?.hash === hash) return { version: head };
    const link = repos.sync.get();
    if (head !== null && link && (await isLinkedHub(link, hubUrl, head))) {
      throw new ConflictError('EXPORT_SAME_HUB', 'This device is already connected to that hub');
    }
    // Based on the version the user agreed to go over, never forced: other data
    // there, or a version newer than the one shown, answers SYNC_BEHIND.
    const version = await new HubClient(hubUrl, fetch).push({
      baseVersion: over?.version ?? null,
      baseHash: over?.hash ?? null,
      force: false,
      snapshot,
      deviceName: link?.deviceName ?? suggestedName,
    });
    if (version.hash !== hash) {
      throw new AppError(502, 'BAD_GATEWAY', 'The hub stored different data than was sent');
    }
    return { version };
  }

  /** Refuses to replace this device's unpushed changes unless forced; returns its hash now. */
  const guardLocal = (link: SyncLink, force: boolean, verb: string): string => {
    const mine = local(link);
    if (mine.changed && !force) {
      throw new ConflictError(
        'SYNC_LOCAL_CHANGES',
        `This device has changes the hub does not; ${verb} would replace them`,
      );
    }
    return mine.hash;
  };

  /** A snapshot from the hub, checked: readable by this version, and the data its hash names. */
  const checkSnapshot = (raw: unknown, hash: string) => {
    const format = (raw as { format?: unknown } | null | undefined)?.format;
    if (format !== SNAPSHOT_FORMAT) {
      throw new AppError(
        502,
        'BAD_GATEWAY',
        `The hub's data is in format ${String(format)}; this version reads ${SNAPSHOT_FORMAT}`,
        undefined,
        'HUB_INCOMPATIBLE',
      );
    }
    const snapshot = snapshotSchema.parse(raw);
    if (snapshotHash(canonicalSnapshotJson(snapshot)) !== hash) {
      throw new AppError(502, 'BAD_GATEWAY', 'The hub sent data that does not match its hash');
    }
    const bad = unreadableRow(snapshot);
    if (bad !== null) throw new AppError(502, 'BAD_GATEWAY', `The hub's data is damaged: ${bad}`);
    return snapshot;
  };

  /**
   * Replaces this device's data with `snapshot` (hash `hash`) and records
   * `syncedTo` as the last synced version, all in one transaction (a crash
   * can't leave new data with the old baseline). `before` is this device's
   * hash when the caller checked it, before awaiting the hub.
   */
  const replaceLocal = (
    link: SyncLink,
    before: string,
    snapshot: Snapshot,
    hash: string,
    syncedTo: HubVersion,
    force: boolean,
    verb: string,
  ) => {
    // Look again: an edit may have landed while the hub answered (another tab).
    // From here on nothing awaits, so nothing else can slip in.
    const fresh = local(link);
    if (fresh.hash !== before && !force && !pullOnly) {
      throw new ConflictError(
        'SYNC_LOCAL_CHANGES',
        `This device changed while ${verb}; ${verb} would replace that change`,
      );
    }
    transaction(db, () => {
      if (fresh.hash !== hash) {
        replaceWithSnapshot(db, snapshot);
        repos.wikilinks.forgetPending();
      }
      repos.sync.markSynced(syncedTo);
    });
    hashCache = null;
  };

  async function pull(force: boolean): Promise<SyncStatus> {
    const link = requireLink();
    const before = guardLocal(link, force, 'pulling');
    const latest = await client(link).latest();
    const snapshot = checkSnapshot(latest.snapshot, latest.head.hash);
    replaceLocal(link, before, snapshot, latest.head.hash, latest.head, force, 'pulling');
    await saveHubConfig(link);
    return statusOf(requireLink(), false, latest.head, null);
  }

  /**
   * The hub's AI reviews (of one note, or all). The list of all is kept on the
   * device, so the newest ones can be read while the hub is out of reach.
   */
  async function aiReviews(nodeId?: string): Promise<DeviceAiReviews> {
    const link = repos.sync.get();
    if (!link) return null;
    const key = 'aiReviews';
    const kept = repos.settings.get(key);
    try {
      const list = await client(link).aiReviews(nodeId);
      if (list === null) return null;
      if (nodeId === undefined) {
        const text = JSON.stringify(list);
        if (text !== kept) repos.settings.set(key, text);
      }
      return { ...list, stale: false };
    } catch (error) {
      if (!(error instanceof AppError) || !OUT_OF_REACH.has(error.reason)) throw error;
      const last = aiReviewListSchema.safeParse(kept === undefined ? null : JSON.parse(kept));
      if (!last.success) return null;
      const reviews = last.data.reviews.filter((r) => nodeId === undefined || r.nodeId === nodeId);
      return { ...last.data, reviews, stale: true };
    }
  }

  /** Has the hub's AI review one note, as it was last pushed. Changes nothing here. */
  async function askAiReview(nodeId: string): Promise<AiReviewAnswer> {
    return client(requireLink()).askAiReview(nodeId);
  }

  /** The hub's kept versions, newest first. */
  async function versions(): Promise<HubVersionList> {
    return { versions: await client(requireLink()).versions() };
  }

  /**
   * Replaces this device's data with an older hub version (the same checks
   * as a pull), then records the hub's *newest* version as synced: the device
   * reads as changed, and a plain push makes the restored data the newest
   * version (older ones stay in the history). Desktop only.
   */
  async function restore(version: number, force: boolean): Promise<SyncStatus> {
    if (pullOnly) throw new ForbiddenError('READ_ONLY', 'This device can only pull');
    const link = requireLink();
    const before = guardLocal(link, force, 'restoring');
    const hub = client(link);
    const kept = await hub.versions();
    const target = kept.find((v) => v.version === version);
    const head = newestVersion(kept);
    if (!target || !head) {
      // The same answer as a version pruned between the list and the fetch.
      throw hubError('HUB_VERSION_GONE', `The hub doesn't keep version ${String(version)}`);
    }
    const snapshot = checkSnapshot(await hub.version(version), target.hash);
    replaceLocal(link, before, snapshot, target.hash, toVersion(head), force, 'restoring');
    const now = localHash();
    const after = requireLink();
    return statusOf(after, isChanged(after, now.hash, now.empty), toVersion(head), null);
  }

  return {
    status,
    aiReviews,
    askAiReview,
    probe,
    connect,
    push,
    exportTo,
    pull,
    versions,
    restore,
    /** This device forgets the hub; its own copy stays. */
    disconnect: () => {
      repos.sync.disconnect();
    },
  };
}

export type SyncService = ReturnType<typeof createSyncService>;
