import { z } from 'zod';
import type { ApiErrorReason, GraphSnapshot } from './api.js';
import type { ExpSnapshot } from './exp.js';
import type { GraphNode } from './schemas/node.js';
import type { Tag } from './schemas/tag.js';

/**
 * Sync through the hub: the one server keeps numbered versions of the
 * whole graph, each a snapshot with a SHA-256 hash. Every device keeps only
 * its current copy. Pushing makes this device's copy the hub's newest
 * version; pulling replaces this device's copy with the newest version.
 * Nothing is merged: whoever pushes last wins, and older versions stay in the
 * hub's history.
 */

/** Bumped whenever the tables or their columns in a snapshot change. */
export const SNAPSHOT_FORMAT = 'km-snapshot/1';

const text = z.string();
const nullableText = z.string().nullable();
const ms = z.number().int();
const nullableMs = z.number().int().nullable();

/**
 * One row per table, with the database's own column names, in column order.
 * Every row is included, tombstones too. Not included: sync state and
 * device settings (device-local), the cached word count (derived) and the tasks
 * that were removed (all tombstoned).
 */
export const snapshotRowSchemas = {
  nodes: z.strictObject({
    id: text,
    /** No longer used (new nodes hold 'note'); kept so every version keeps its hash and older apps read it. */
    type: text,
    title: text,
    content: text,
    props: text,
    created_at: ms,
    updated_at: ms,
    deleted_at: nullableMs,
  }),
  node_layouts: z.strictObject({
    node_id: text,
    pos_x: z.number().nullable(),
    pos_y: z.number().nullable(),
    updated_at: ms,
  }),
  edges: z.strictObject({
    id: text,
    from_id: text,
    to_id: text,
    name: text,
    props: text,
    created_at: ms,
    updated_at: ms,
    deleted_at: nullableMs,
  }),
  tags: z.strictObject({
    id: text,
    name: text,
    parent_id: nullableText,
    color: nullableText,
    created_at: ms,
    updated_at: ms,
    deleted_at: nullableMs,
  }),
  node_tags: z.strictObject({
    node_id: text,
    tag_id: text,
    created_at: ms,
    updated_at: ms,
    deleted_at: nullableMs,
  }),
  why_sessions: z.strictObject({
    id: text,
    node_id: text,
    summary: text,
    conclusion: text,
    whys: text,
    created_at: ms,
    updated_at: ms,
    deleted_at: nullableMs,
  }),
  /** Spaced repetition (review.ts). Added after format 1: see OPTIONAL_TABLES. */
  review_cards: z.strictObject({
    id: text,
    kind: text,
    node_id: text,
    other_node_id: nullableText,
    step: z.number().int(),
    due_at: ms,
    created_at: ms,
    updated_at: ms,
    deleted_at: nullableMs,
  }),
} as const;

export type SnapshotTable = keyof typeof snapshotRowSchemas;
export const SNAPSHOT_TABLES = Object.keys(snapshotRowSchemas) as SnapshotTable[];

/** Each table's primary key columns: rows are sorted by them, so a snapshot's JSON is canonical. */
export const SNAPSHOT_KEYS: Record<SnapshotTable, readonly string[]> = {
  nodes: ['id'],
  node_layouts: ['node_id'],
  edges: ['id'],
  tags: ['id'],
  node_tags: ['node_id', 'tag_id'],
  why_sessions: ['id'],
  review_cards: ['id'],
};

/**
 * Tables added to format 1 later. Left out of a snapshot's JSON while they
 * have no rows, so every version made before them keeps its hash (no device
 * suddenly looks changed after an upgrade). A table that changes an existing
 * one's shape still needs a new SNAPSHOT_FORMAT.
 */
export const OPTIONAL_TABLES: ReadonlySet<SnapshotTable> = new Set(['review_cards']);

export const snapshotSchema = z.strictObject({
  format: z.literal(SNAPSHOT_FORMAT),
  tables: z.strictObject({
    nodes: z.array(snapshotRowSchemas.nodes),
    node_layouts: z.array(snapshotRowSchemas.node_layouts),
    edges: z.array(snapshotRowSchemas.edges),
    tags: z.array(snapshotRowSchemas.tags),
    node_tags: z.array(snapshotRowSchemas.node_tags),
    why_sessions: z.array(snapshotRowSchemas.why_sessions),
    review_cards: z.array(snapshotRowSchemas.review_cards).default([]),
  }),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

/** A version on the hub. */
export interface HubVersion {
  version: number;
  /** SHA-256 (hex) of the snapshot's canonical JSON. */
  hash: string;
  createdAt: number;
  /** The device that pushed it. */
  deviceName: string;
}

export const hubUrlSchema = z
  .string()
  .trim()
  .max(2000)
  .transform((v) => v.replace(/\/+$/, ''))
  // http(s), a host (no user:password@), an optional path; no query or fragment.
  .refine(
    (v) => /^https?:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/i.test(v),
    'Expected an http(s) address, e.g. https://my-pc.your-tailnet.ts.net',
  );

/** The default port of a hub (KM_PORT). */
export const HUB_DEFAULT_PORT = 4317;

/**
 * Completes a hub address typed without a scheme: a Tailscale name
 * (`*.ts.net`, served by `tailscale serve`) gets https://, a bare IPv4
 * address gets http:// and the hub's default port. Anything else without a
 * scheme is ambiguous: `{ ok: false }`, so the form can ask for http(s)://.
 * An address that already has a scheme is returned as typed (trimmed).
 */
export function normalizeHubUrl(input: string): { ok: true; url: string } | { ok: false } {
  const value = input.trim();
  if (value === '') return { ok: false };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return { ok: true, url: value };
  const host = (value.split(/[/?#]/)[0] ?? '').toLowerCase();
  const hostname = host.replace(/:\d+$/, '').replace(/\.$/, '');
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(hostname)) {
    return { ok: true, url: `https://${value}` };
  }
  const ipv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname);
  if (ipv4 && hostname.split('.').every((part) => Number(part) < 256)) {
    const withPort = host === hostname ? `${host}:${String(HUB_DEFAULT_PORT)}` : host;
    return { ok: true, url: `http://${withPort}${value.slice(host.length)}` };
  }
  return { ok: false };
}

export const deviceNameSchema = z.string().trim().min(1).max(64);

/** Every hub's head and config answers carry this, so a device can tell it found a hub. */
export const HUB_APP = 'knowledge-manager';

/** GET /api/hub/head (on the hub). */
export interface HubHead {
  app: typeof HUB_APP;
  snapshotFormat: string;
  head: HubVersion | null;
}

/** GET /api/hub/config (on the hub). Public: it holds no graph data. */
export interface HubConfig {
  app: typeof HUB_APP;
  snapshotFormat: string;
  levelConfig: unknown;
  /** The address the operator wants browsers to use (KM_PUBLIC_URL), if set. */
  publicUrl?: string;
}

/** POST /api/hub/versions (on the hub). */
export const hubPushInputSchema = z.strictObject({
  /** The version this device last synced; null if never. */
  baseVersion: z.number().int().positive().nullable(),
  /** Its hash, checked too: a hub restored from a backup can reuse a number for other data. */
  baseHash: z.string().nullable().default(null),
  /** Push even though the hub has a version this device hasn't pulled. */
  force: z.boolean().default(false),
  snapshot: snapshotSchema,
  /** Shown in the hub's version history; older devices don't send it. */
  deviceName: deviceNameSchema.optional(),
});
export type HubPushInput = z.input<typeof hubPushInputSchema>;

/** GET /api/hub/latest (on the hub). */
export interface HubLatest {
  head: HubVersion;
  snapshot: Snapshot;
}

/** One kept version in the hub's history. */
export interface HubVersionInfo extends HubVersion {
  /** Size of the snapshot's JSON, in bytes (before compression). */
  sizeBytes: number;
}

/**
 * GET /api/hub/versions (on the hub), and GET /api/sync/versions on the
 * device: the kept versions, newest first. GET /api/hub/versions/:n sends
 * one version's snapshot (the JSON alone; its hash is in this list).
 */
export interface HubVersionList {
  versions: HubVersionInfo[];
}

/**
 * POST /api/sync/restore (on the device): replace this device's data with an
 * older hub version. The device then reads as changed against the hub's
 * newest version, so a plain push makes the restored data the newest again.
 */
export const syncRestoreInputSchema = z.strictObject({
  version: z.number().int().positive(),
  /** Overwrite this device's unpushed changes (after the user confirmed). */
  force: z.boolean().default(false),
});
export type SyncRestoreInput = z.input<typeof syncRestoreInputSchema>;

/**
 * POST /api/sync/connect (the device's local API): link this device to the
 * hub at this address (checked first). Connecting again to another address
 * keeps what was last synced: a different hub refuses the push (SYNC_BEHIND).
 */
export const syncConnectInputSchema = z.strictObject({
  hubUrl: hubUrlSchema,
  deviceName: deviceNameSchema,
});
export type SyncConnectInput = z.input<typeof syncConnectInputSchema>;

/** GET /api/sync/probe?hubUrl= (on the device): is there a hub at this address? Saves nothing. */
export const syncProbeQuerySchema = z.strictObject({ hubUrl: hubUrlSchema });

export interface SyncProbeResult {
  /** The hub's newest version; null when it has none yet. */
  head: HubVersion | null;
}

/**
 * POST /api/sync/export (on the device): send this device's copy to another
 * hub as its newest version, e.g. to move to a new server. Neither the copy
 * nor the link to the current hub changes.
 */
export const syncExportInputSchema = z.strictObject({
  hubUrl: hubUrlSchema,
  /** The other data on that hub the user agreed to go over: its newest version, as shown. */
  over: z
    .strictObject({ version: z.number().int().positive(), hash: z.string() })
    .nullable()
    .default(null),
});
export type SyncExportInput = z.input<typeof syncExportInputSchema>;

export interface SyncExportResult {
  /** What the copy is on that hub now. */
  version: HubVersion;
}

/** POST /api/sync/push and /api/sync/pull. */
export const syncActionInputSchema = z.strictObject({
  /** Overwrite anyway (after the user confirmed the warning). */
  force: z.boolean().default(false),
});
export type SyncActionInput = z.input<typeof syncActionInputSchema>;

/** GET /api/sync/status (on the device). */
export type SyncStatus =
  | {
      connected: false;
      /** A default name for this device (the machine's host name). */
      suggestedName: string;
    }
  | {
      connected: true;
      hubUrl: string;
      deviceName: string;
      /** The version this device last pushed or pulled. */
      synced: HubVersion | null;
      /** This device's data differs from that version (or was never synced). */
      localChanged: boolean;
      /**
       * Why the hub couldn't be asked: HUB_UNREACHABLE (no network, or it is
       * down), HUB_DENIED, ...; null when it answered.
       */
      problem: ApiErrorReason | null;
      /** The hub's newest version; null when it has none yet, or didn't answer. */
      hub: HubVersion | null;
    };

export type SyncState =
  | 'off'
  /** The hub didn't answer. */
  | 'offline'
  /** The hub answered, but refused (see `problem`). */
  | 'error'
  | 'upToDate'
  /** This device has changes to push. */
  | 'changes'
  /** The hub has a version this device hasn't pulled. */
  | 'behind'
  /** Both: pushing or pulling overwrites one side. */
  | 'diverged';

/** Is the hub's newest version one this device doesn't have? */
export function hubIsNewer(status: SyncStatus): boolean {
  if (!status.connected || status.problem !== null || status.hub === null) return false;
  return status.hub.hash !== status.synced?.hash;
}

export function syncState(status: SyncStatus): SyncState {
  if (!status.connected) return 'off';
  if (status.problem === 'HUB_UNREACHABLE') return 'offline';
  if (status.problem !== null) return 'error';
  const behind = hubIsNewer(status);
  if (behind) return status.localChanged ? 'diverged' : 'behind';
  return status.localChanged ? 'changes' : 'upToDate';
}

/**
 * GET /api/hub/latest/view (on the hub): the newest version as the read-only
 * phone app shows it, already in API shapes, so the phone needs no database.
 */
export interface PhoneView {
  head: HubVersion;
  graph: GraphSnapshot;
  /** Every live node, in full. */
  nodes: GraphNode[];
  tags: Tag[];
  exp: ExpSnapshot;
}
