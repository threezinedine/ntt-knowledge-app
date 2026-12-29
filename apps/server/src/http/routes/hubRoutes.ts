import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import {
  HUB_APP,
  hubPushInputSchema,
  SNAPSHOT_FORMAT,
  type ApiErrorBody,
  type HubConfig,
  type HubHead,
  type HubVersion,
  type HubVersionList,
  type LevelConfig,
  type Snapshot,
} from '@km/core';
import { AppError, ConflictError, replaceWithSnapshot, unreadableRow } from '@km/engine';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { IN_MEMORY, openDatabase } from '../../db/database.js';
import { hashSnapshot } from '../../hash.js';
import { compressSnapshot, type HubRepository } from '../../repositories/hubRepository.js';
import { hostnameOf, LOOPBACK_HOSTS, type HostMatcher } from '../hostGuard.js';
import { parse } from '../validation.js';

export interface HubOptions {
  /** How many versions the hub keeps (older ones are dropped). */
  keepVersions: number;
}

export const HUB_ROUTE_PREFIX = '/api/hub/';

/** A pushed snapshot can be far larger than a normal request. */
const PUSH_BODY_LIMIT = 256 * 1024 * 1024;

/** Shown in the version history when a device doesn't name itself (an older app). */
const UNKNOWN_DEVICE = 'Unknown device';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

const versionParams = z.strictObject({ n: z.coerce.number().int().positive() });

/**
 * The hub: the one server, keeping numbered versions of the whole graph for
 * the devices that sync with it (see @km/core sync.ts). The devices (web
 * app, phone app) keep their own copy and do all the work on it. There is no
 * sign-in: the hub is reached over the owner's Tailscale network, behind the
 * host guard (hostGuard.ts) and the write rule below.
 */
export function registerHubRoutes(
  app: FastifyInstance,
  hub: HubRepository,
  options: HubOptions & {
    levelConfig: LevelConfig;
    allowedHost: HostMatcher;
    /** This machine's name: its own Tailscale page is `<short name>.<tailnet>.ts.net`. */
    machineName: string;
    publicUrl?: string;
  },
): void {
  const ownNames = ownPageNames(options.machineName, options.publicUrl);
  // Cross-site writes: a hub write must be JSON (not CORS-safelisted, so a
  // foreign page would need a preflight the hub never answers): that is the
  // real barrier. As defence in depth, a browser's Origin, when sent, must be
  // the hub's own page (see originAllowed).
  app.addHook('onRequest', async (request, reply) => {
    const route = request.routeOptions.url;
    if (route === undefined || !route.startsWith(HUB_ROUTE_PREFIX)) return;
    if (request.method === 'GET' || request.method === 'HEAD') return;
    const origin = request.headers.origin;
    if (
      origin !== undefined &&
      !originAllowed(origin, request.headers.host, options.allowedHost, ownNames)
    ) {
      await reply.status(403).send(errorBody('FORBIDDEN', `Origin "${origin}" may not write here`));
      return;
    }
    const type = (request.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') {
      await reply
        .status(415)
        .send(errorBody('UNSUPPORTED_MEDIA_TYPE', 'Hub writes must be application/json'));
    }
  });

  const identity = { app: HUB_APP, snapshotFormat: SNAPSHOT_FORMAT } as const;

  app.get('/api/hub/head', (): HubHead => ({ ...identity, head: hub.head() }));

  app.get('/api/hub/latest', async (request, reply) => {
    const latest = await hub.snapshot();
    if (!latest)
      throw new AppError(404, 'NOT_FOUND', 'The hub has no version yet', undefined, 'HUB_EMPTY');
    // The stored text is already canonical JSON: splice it in rather than re-encode it.
    const body = `{"head":${JSON.stringify(latest.head)},"snapshot":${latest.json}}`;
    return sendJson(request, reply, body);
  });

  // The history: what each kept version is, without the data.
  app.get('/api/hub/versions', (): HubVersionList => ({ versions: hub.versions() }));

  // One kept version's snapshot (the JSON alone; its hash is in the list above).
  app.get('/api/hub/versions/:n', async (request, reply) => {
    const { n } = parse(versionParams, request.params);
    const found = hub.stored(n);
    if (!found) {
      throw new AppError(
        404,
        'NOT_FOUND',
        `The hub doesn't keep version ${String(n)}`,
        undefined,
        'HUB_VERSION_GONE',
      );
    }
    void reply.type('application/json; charset=utf-8');
    // Stored gzipped: send those bytes as they are to a client that takes gzip.
    if (acceptsGzip(request)) {
      return reply.header('content-encoding', 'gzip').send(Buffer.from(found.gzipped));
    }
    return reply.send(await gunzipAsync(found.gzipped));
  });

  // The level table, so EXP counts the same on every device.
  app.get('/api/hub/config', (): HubConfig => ({
    ...identity,
    levelConfig: options.levelConfig,
    ...(options.publicUrl !== undefined ? { publicUrl: options.publicUrl } : {}),
  }));

  app.post('/api/hub/versions', { bodyLimit: PUSH_BODY_LIMIT }, async (request, reply) => {
    const raw = request.body as { snapshot?: { format?: unknown } } | undefined;
    if (raw?.snapshot?.format !== undefined && raw.snapshot.format !== SNAPSHOT_FORMAT) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Expected ${SNAPSHOT_FORMAT}`,
        undefined,
        'HUB_INCOMPATIBLE',
      );
    }
    const input = parse(hubPushInputSchema, request.body);
    const { json, hash } = hashSnapshot(input.snapshot);
    // A retry of the newest version: answered before the costly checks below
    // (the same data was already checked when it was kept).
    const known = hub.head();
    if (known?.hash === hash) return reply.status(200).send(known);
    checkImportable(input.snapshot);
    // Compress before looking at the head: from that look to the insert,
    // nothing may await (another push could slip in between).
    const gzipped = await compressSnapshot(json);

    const head = hub.head();
    // The same data as the newest version: nothing new to keep, and no
    // conflict either (a retry after a lost answer, or two devices with the
    // same data). Answered before the base check, so the retry succeeds.
    // Checked again here: another push may have landed while compressing.
    if (head?.hash === hash) return reply.status(200).send(head);
    const onHead =
      head !== null &&
      head.version === input.baseVersion &&
      (input.baseHash === null || head.hash === input.baseHash);
    if (head && !onHead && !input.force) {
      throw new ConflictError(
        'SYNC_BEHIND',
        `The hub has version ${String(head.version)}, which this device hasn't pulled`,
        { head },
      );
    }
    const deviceName = input.deviceName ?? UNKNOWN_DEVICE;
    const version: HubVersion = hub.add(
      { hash, json, gzipped, baseVersion: input.baseVersion, deviceName },
      options.keepVersions,
    );
    request.log.info({ version: version.version, device: deviceName }, 'Hub: new version');
    return reply.status(201).send(version);
  });
}

function errorBody(code: ApiErrorBody['error']['code'], message: string): ApiErrorBody {
  return { error: { code, message } };
}

/** The hub's own page names, besides the request's Host: KM_PUBLIC_URL's, and this machine's Tailscale name. */
interface OwnPageNames {
  publicHost: string | null;
  machineShort: string;
}

function ownPageNames(machineName: string, publicUrl: string | undefined): OwnPageNames {
  let publicHost: string | null = null;
  if (publicUrl !== undefined) {
    try {
      publicHost = hostnameOf(new URL(publicUrl).host);
    } catch {
      publicHost = null;
    }
  }
  const machine = machineName.trim().toLowerCase();
  return { publicHost, machineShort: machine.split('.')[0] ?? machine };
}

/**
 * A browser's Origin must be the hub's own page: the same hostname as the
 * request's Host (the port may differ, e.g. the Vite dev server). When Host is
 * loopback (a local proxy forwarding to 127.0.0.1), the Origin must be
 * loopback too, or the hub's own name: KM_PUBLIC_URL's host, or this
 * machine's Tailscale name (`<machine>.<tailnet>.ts.net`). Never any other
 * `*.ts.net` page (someone else's Funnel site).
 */
function originAllowed(
  origin: string,
  hostHeader: string | undefined,
  allowedHost: HostMatcher,
  own: OwnPageNames,
): boolean {
  let from: string;
  try {
    from = hostnameOf(new URL(origin).host);
  } catch {
    return false; // "null" (a sandboxed page, a file) or garbage
  }
  if (from === '' || !allowedHost(from)) return false;
  const to = hostnameOf(hostHeader ?? '');
  if (from === to) return true;
  const loopback = (name: string) => (LOOPBACK_HOSTS as readonly string[]).includes(name);
  if (!loopback(to)) return false;
  if (loopback(from) || from === own.publicHost) return true;
  return (
    own.machineShort !== '' && from.endsWith('.ts.net') && from.split('.')[0] === own.machineShort
  );
}

const acceptsGzip = (request: FastifyRequest): boolean =>
  /\bgzip\b/.test(request.headers['accept-encoding'] ?? '');

/** JSON text, gzipped when the client accepts it (snapshots compress well). */
async function sendJson(
  request: FastifyRequest,
  reply: FastifyReply,
  body: string,
): Promise<FastifyReply> {
  void reply.type('application/json; charset=utf-8');
  if (acceptsGzip(request)) {
    return reply.header('content-encoding', 'gzip').send(await gzipAsync(body));
  }
  return reply.send(body);
}

/** Refuses a snapshot that would fail to load on a device (dangling references, bad JSON). */
function checkImportable(snapshot: Snapshot): void {
  const db = openDatabase(IN_MEMORY);
  try {
    const bad = unreadableRow(snapshot);
    if (bad !== null) throw new Error(bad);
    replaceWithSnapshot(db, snapshot);
  } catch (error) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `The snapshot can't be loaded: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    db.close();
  }
}
