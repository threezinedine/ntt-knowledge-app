import { gunzipSync } from 'node:zlib';
import {
  levelConfigSchema,
  SNAPSHOT_FORMAT,
  snapshotSchema,
  type ApiErrorBody,
  type ExpSnapshot,
  type GraphNode,
  type HubVersion,
  type HubVersionList,
  type ReviewToday,
  type Snapshot,
  type SyncExportResult,
  type SyncStatus,
} from '@km/core';
import {
  canonicalSnapshotJson,
  readSnapshot,
  replaceWithSnapshot,
  snapshotHash,
  type FetchLike,
} from '@km/engine';
import { createTestApp as createDevice, type TestApp as Device } from '@km/engine/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedFirstVersion } from '../seed.js';
import { createTestApp, injectFetch, type TestApp as Hub } from '../testing/testApp.js';

// Devices (a web app's or the phone's own copy, run by the engine) sync with
// the one server, the hub.

const HUB_URL = 'http://hub.test:4317';

let hub: Hub;
let a: Device;
let b: Device;
let fetch: FetchLike;

beforeEach(async () => {
  hub = await createTestApp({ hub: { keepVersions: 3 } });
  fetch = injectFetch(() => hub.app);
  a = await createDevice({ fetch });
  b = await createDevice({ fetch });
});
afterEach(async () => {
  await Promise.all([hub.close(), a.close(), b.close()]);
});

const connect = (t: Device, deviceName: string) =>
  t.request<SyncStatus>('POST', '/api/sync/connect', { hubUrl: HUB_URL, deviceName });
const status = async (t: Device) => (await t.request<SyncStatus>('GET', '/api/sync/status')).body;
const push = (t: Device, force = false) =>
  t.request<SyncStatus & ApiErrorBody>('POST', '/api/sync/push', { force });
const pull = (t: Device, force = false) =>
  t.request<SyncStatus & ApiErrorBody>('POST', '/api/sync/pull', { force });
const createNode = async (t: Device, title: string, content = '') =>
  (await t.request<GraphNode>('POST', '/api/nodes', { title, content })).body;
const titles = async (t: Device) =>
  (await t.request<GraphNode[]>('GET', '/api/nodes')).body.map((n) => n.title).sort();
const connected = (s: SyncStatus) => {
  if (!s.connected) throw new Error('not connected');
  return s;
};

describe('snapshots', () => {
  it('hash the same data the same way, whatever order the rows come in', async () => {
    await createNode(a, 'One');
    await createNode(a, 'Two');
    const snap = readSnapshot(a.db);
    const reversed: Snapshot = {
      ...snap,
      tables: { ...snap.tables, nodes: [...snap.tables.nodes].reverse() },
    };
    expect(canonicalSnapshotJson(reversed)).toBe(canonicalSnapshotJson(snap));
  });

  it('load into another database as they were, word counts included', async () => {
    const node = await createNode(a, 'Rust', 'one two three');
    const tag = (await a.request<{ id: string }>('POST', '/api/tags', { name: 'Lang' })).body;
    await a.request('PUT', `/api/nodes/${node.id}/tags/${tag.id}`);
    replaceWithSnapshot(b.db, readSnapshot(a.db));
    expect((await b.request<GraphNode>('GET', `/api/nodes/${node.id}`)).body).toEqual(
      (await a.request<GraphNode>('GET', `/api/nodes/${node.id}`)).body,
    );
    expect(b.db.prepare('SELECT content_words FROM nodes').get()).toEqual({ content_words: 3 });
    const hashOf = (t: Device) => snapshotHash(canonicalSnapshotJson(readSnapshot(t.db)));
    expect(hashOf(b)).toBe(hashOf(a));
  });
});

describe('sync through a hub', () => {
  it('starts disconnected, with a suggested device name', async () => {
    const s = await status(a);
    expect(s.connected).toBe(false);
    expect(!s.connected && s.suggestedName.length).toBeGreaterThan(0);
  });

  it('pushes one device and pulls it into another', async () => {
    await createNode(a, 'From A');
    expect(connected((await connect(a, 'PC A')).body)).toMatchObject({
      localChanged: true,
      synced: null,
      hub: null,
      problem: null,
    });
    const pushed = await push(a);
    expect(pushed.status).toBe(200);
    expect(connected(pushed.body)).toMatchObject({ localChanged: false });
    expect(connected(pushed.body).synced).toMatchObject({ version: 1, deviceName: 'PC A' });

    await connect(b, 'PC B');
    const behind = connected(await status(b));
    expect(behind).toMatchObject({ localChanged: false, synced: null });
    expect(behind.hub?.version).toBe(1);

    expect((await pull(b)).status).toBe(200);
    expect(await titles(b)).toEqual(['From A']);
    expect(connected(await status(b))).toMatchObject({ localChanged: false });
    expect(connected(await status(b)).synced?.version).toBe(1);
  });

  it('refuses to push over a version this device has not pulled, unless forced', async () => {
    await connect(a, 'PC A');
    await connect(b, 'PC B');
    await createNode(a, 'A1');
    await push(a); // v1
    await pull(b);
    await createNode(b, 'B1');
    await push(b); // v2
    await createNode(a, 'A2'); // A edits on top of v1: both sides changed

    const s = connected(await status(a));
    expect(s.localChanged).toBe(true);
    expect(s.hub?.version).toBe(2);

    const refused = await push(a);
    expect(refused.status).toBe(409);
    expect(refused.body.error.reason).toBe('SYNC_BEHIND');

    expect((await push(a, true)).status).toBe(200); // v3: A's data wins
    await pull(b, true);
    expect(await titles(b)).toEqual(['A1', 'A2']);
  });

  it('refuses to pull over changes the hub does not have, unless forced', async () => {
    await connect(a, 'PC A');
    await connect(b, 'PC B');
    await createNode(a, 'A1');
    await push(a);
    await createNode(b, 'Only on B');

    const refused = await pull(b);
    expect(refused.status).toBe(409);
    expect(refused.body.error.reason).toBe('SYNC_LOCAL_CHANGES');
    expect(await titles(b)).toEqual(['Only on B']);

    expect((await pull(b, true)).status).toBe(200);
    expect(await titles(b)).toEqual(['A1']);
  });

  it('pushing unchanged data adds no version', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'Same');
    await push(a);
    await push(a);
    expect(connected(await status(a)).hub?.version).toBe(1);
  });

  it('keeps only the newest versions', async () => {
    await connect(a, 'PC A');
    for (const title of ['1', '2', '3', '4', '5']) {
      await createNode(a, title);
      await push(a);
    }
    const versions = hub.db.prepare('SELECT version FROM hub_versions ORDER BY version').all();
    expect(versions).toEqual([{ version: 3 }, { version: 4 }, { version: 5 }]);
  });

  it('reports an unreachable hub without failing', async () => {
    await connect(a, 'PC A');
    a.db.prepare("UPDATE sync_state SET hub_url = 'http://unreachable:1'").run();
    expect(connected(await status(a))).toMatchObject({ problem: 'HUB_UNREACHABLE', hub: null });
    const res = await push(a);
    expect(res.status).toBe(502);
    expect(res.body.error.reason).toBe('HUB_UNREACHABLE');
  });

  it('something that is not a hub says so', async () => {
    const c = await createDevice({
      fetch: () => Promise.resolve(new Response('<html>nope</html>', { status: 404 })),
    });
    const res = await c.request<ApiErrorBody>('POST', '/api/sync/connect', {
      hubUrl: HUB_URL,
      deviceName: 'X',
    });
    expect(res.status).toBe(502);
    expect(res.body.error.reason).toBe('HUB_NOT_ENABLED');
    await c.close();
  });

  it('push and pull need a connection', async () => {
    const res = await push(a);
    expect(res.status).toBe(409);
    expect(res.body.error.reason).toBe('SYNC_NOT_CONNECTED');
  });

  it('disconnecting forgets the hub', async () => {
    await connect(a, 'PC A');
    expect((await a.request('DELETE', '/api/sync')).status).toBe(204);
    expect((await status(a)).connected).toBe(false);
  });

  it('validates the hub address', async () => {
    const res = await a.request('POST', '/api/sync/connect', {
      hubUrl: 'ftp://x',
      deviceName: 'X',
    });
    expect(res.status).toBe(400);
  });
});

describe('the hub', () => {
  const pushRaw = (payload: object, headers: Record<string, string> = {}) =>
    hub.app.inject({ method: 'POST', url: '/api/hub/versions', headers, payload });

  it('answers head, latest and pushes without any sign-in', async () => {
    const head = await hub.app.inject({ method: 'GET', url: '/api/hub/head' });
    expect(head.statusCode).toBe(200);
    expect(head.json()).toEqual({
      app: 'knowledge-manager',
      snapshotFormat: SNAPSHOT_FORMAT,
      head: null,
    });
    const pushed = await pushRaw({ baseVersion: null, snapshot: readSnapshot(a.db) });
    expect(pushed.statusCode).toBe(201);
    const latest = await hub.app.inject({ method: 'GET', url: '/api/hub/latest' });
    expect(latest.statusCode).toBe(200);
    // A leftover token from an older app is simply ignored.
    const old = await hub.app.inject({
      method: 'GET',
      url: '/api/hub/head',
      headers: { authorization: 'Bearer old-token' },
    });
    expect(old.statusCode).toBe(200);
  });

  it('records the device name a push brings, or "Unknown device"', async () => {
    await createNode(a, 'One');
    const unnamed = await pushRaw({ baseVersion: null, snapshot: readSnapshot(a.db) });
    expect(unnamed.statusCode).toBe(201);
    expect(unnamed.json<HubVersion>().deviceName).toBe('Unknown device');
    await createNode(a, 'Two');
    const named = await pushRaw({
      baseVersion: 1,
      snapshot: readSnapshot(a.db),
      deviceName: 'Laptop',
    });
    expect(named.statusCode).toBe(201);
    expect(named.json<HubVersion>().deviceName).toBe('Laptop');
    expect(hub.db.prepare('SELECT device_id FROM hub_versions').all()).toEqual([
      { device_id: 'device' },
      { device_id: 'device' },
    ]);
  });

  it('a device’s push carries its name', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'Named');
    expect(connected((await push(a)).body).synced?.deviceName).toBe('PC A');
  });

  it('says what it is in head and config', async () => {
    const config = await hub.request<{ app: string; snapshotFormat: string; publicUrl?: string }>(
      'GET',
      '/api/hub/config',
    );
    expect(config.body).toMatchObject({
      app: 'knowledge-manager',
      snapshotFormat: SNAPSHOT_FORMAT,
    });
    expect(config.body.publicUrl).toBeUndefined();
    const withUrl = await createTestApp({ publicUrl: 'https://pc.tail1.ts.net' });
    expect(
      (await withUrl.request<{ publicUrl: string }>('GET', '/api/hub/config')).body.publicUrl,
    ).toBe('https://pc.tail1.ts.net');
    await withUrl.close();
  });

  it('refuses a card that points at a missing node', async () => {
    const snapshot = readSnapshot(a.db);
    snapshot.tables.review_cards.push({
      id: 'card',
      kind: 'dig',
      node_id: 'missing',
      other_node_id: null,
      step: 1,
      due_at: 0,
      created_at: 0,
      updated_at: 0,
      deleted_at: null,
    });
    const res = await pushRaw({ baseVersion: null, snapshot });
    expect(res.statusCode).toBe(400);
  });

  it('refuses JSON columns no device could read back', async () => {
    const node = await createNode(a, 'One');
    await a.request('POST', `/api/nodes/${node.id}/whys`, {
      whys: [{ question: 'q', answer: 'a', children: [] }],
    });
    const good = readSnapshot(a.db);
    for (const props of ['null', '[1]', '7', '{oops']) {
      const nodes = good.tables.nodes.map((n) => ({ ...n, props }));
      const snapshot = { ...good, tables: { ...good.tables, nodes } };
      const res = await hub.request('POST', '/api/hub/versions', { baseVersion: null, snapshot });
      expect(res.status, props).toBe(400);
    }
    const why_sessions = good.tables.why_sessions.map((w) => ({ ...w, whys: '{}' }));
    const snapshot = { ...good, tables: { ...good.tables, why_sessions } };
    expect(
      (await hub.request('POST', '/api/hub/versions', { baseVersion: null, snapshot })).status,
    ).toBe(400);
  });

  it('refuses a snapshot that would not load', async () => {
    const snapshot = readSnapshot(a.db);
    snapshot.tables.node_layouts.push({ node_id: 'missing', pos_x: 1, pos_y: 2, updated_at: 1 });
    const res = await pushRaw({ baseVersion: null, snapshot });
    expect(res.statusCode).toBe(400);
    expect(hub.db.prepare('SELECT COUNT(*) AS n FROM hub_versions').get()).toEqual({ n: 0 });
  });

  it('gzips what it sends when asked to', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'Zip');
    await push(a);
    const res = await hub.app.inject({
      method: 'GET',
      url: '/api/hub/latest',
      headers: { 'accept-encoding': 'gzip' },
    });
    expect(res.headers['content-encoding']).toBe('gzip');
    const head = (await status(a)) as { hub: HubVersion };
    expect(head.hub.version).toBe(1);
  });
});

describe('connecting', () => {
  it('a probe finds the hub and saves nothing', async () => {
    const res = await a.request<{ head: HubVersion | null }>(
      'GET',
      `/api/sync/probe?hubUrl=${encodeURIComponent(HUB_URL)}`,
    );
    expect(res).toEqual({ status: 200, body: { head: null } });
    expect((await status(a)).connected).toBe(false);
    expect(a.db.prepare('SELECT COUNT(*) AS n FROM sync_state').get()).toEqual({ n: 0 });
    expect(a.db.prepare('SELECT COUNT(*) AS n FROM device_settings').get()).toEqual({ n: 0 });
  });

  it('a probe says why an address is no hub', async () => {
    const probe = async (t: Device, hubUrl = HUB_URL) =>
      (await t.request<ApiErrorBody>('GET', `/api/sync/probe?hubUrl=${encodeURIComponent(hubUrl)}`))
        .body.error.reason;
    expect(await probe(a, 'http://unreachable:1')).toBe('HUB_UNREACHABLE');
    const answering = (status: number, body: unknown) =>
      createDevice({
        fetch: () => Promise.resolve(new Response(JSON.stringify(body), { status })),
      });
    const cases: [number, unknown, string][] = [
      [200, { head: null }, 'HUB_NOT_ENABLED'], // an older hub, or something else
      [
        200,
        { app: 'knowledge-manager', snapshotFormat: 'km-snapshot/99', head: null },
        'HUB_INCOMPATIBLE',
      ],
      [403, { error: { code: 'FORBIDDEN_HOST', message: 'x' } }, 'HUB_HOST_REFUSED'],
      [401, { error: { code: 'UNAUTHORIZED', message: 'x' } }, 'HUB_DENIED'],
      [403, { error: { code: 'FORBIDDEN', reason: 'HUB_FUNNEL', message: 'x' } }, 'HUB_FUNNEL'],
      [500, { error: { code: 'INTERNAL_ERROR', message: 'x' } }, 'HUB_ERROR'],
      [502, 'Bad gateway', 'HUB_NOT_ENABLED'], // a proxy's own page, not a hub's error
    ];
    for (const [code, body, reason] of cases) {
      const t = await answering(code, body);
      expect(await probe(t), reason).toBe(reason);
      expect(t.db.prepare('SELECT COUNT(*) AS n FROM sync_state').get()).toEqual({ n: 0 });
      await t.close();
    }
  });

  it('connecting to another address keeps what was last synced, unpushed edits too', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'Pushed');
    await push(a);
    await createNode(a, 'Not pushed yet');
    const res = await a.request<SyncStatus>('POST', '/api/sync/connect', {
      hubUrl: 'http://km-hub.tail1234.ts.net',
      deviceName: 'PC A renamed',
    });
    expect(res.status).toBe(200);
    const s = connected(res.body);
    expect(s).toMatchObject({
      hubUrl: 'http://km-hub.tail1234.ts.net',
      deviceName: 'PC A renamed',
      localChanged: true,
    });
    expect(s.synced?.version).toBe(1);
    expect(a.db.prepare('SELECT token FROM sync_state').get()).toEqual({ token: '' });
  });

  it('a failed connect leaves the link as it was', async () => {
    await connect(a, 'PC A');
    const res = await a.request<ApiErrorBody>('POST', '/api/sync/connect', {
      hubUrl: 'http://unreachable:1',
      deviceName: 'X',
    });
    expect(res.status).toBe(502);
    expect(connected(await status(a)).hubUrl).toBe(HUB_URL);
  });
});

describe('review cards through the hub', () => {
  const answer = (t: Device, nodeId: string) =>
    t.request('POST', '/api/review/answer', { kind: 'dig', nodeId, result: 'done' });

  it('a push with cards hashes the same on the hub, and a pull restores them', async () => {
    await connect(a, 'PC A');
    await connect(b, 'PC B');
    const n = await createNode(a, 'Shallow');
    await answer(a, n.id);
    expect((await push(a)).status).toBe(200);
    const after = connected(await status(a));
    expect(after.localChanged).toBe(false); // the hub's hash is the device's own
    expect(after.hub?.hash).toBe(snapshotHash(canonicalSnapshotJson(readSnapshot(a.db))));

    expect((await pull(b)).status).toBe(200);
    expect(b.db.prepare('SELECT COUNT(*) AS n FROM review_cards').get()).toEqual({ n: 1 });
    // Done today: not due on the other device either.
    const today = (await b.request<ReviewToday>('GET', '/api/review')).body;
    expect(today.cards).toEqual([]);
    expect(connected(await status(b)).localChanged).toBe(false);
  });

  it('a snapshot from before review cards (no such key) reads and hashes as it was', async () => {
    await createNode(a, 'Old');
    const json = canonicalSnapshotJson(readSnapshot(a.db));
    expect(json).not.toContain('review_cards'); // what every older version looks like
    const parsed = snapshotSchema.parse(JSON.parse(json));
    expect(parsed.tables.review_cards).toEqual([]);
    expect(canonicalSnapshotJson(parsed)).toBe(json);
  });
});

describe('sync review fixes', () => {
  it('a pull refuses an edit that lands while the hub is answering', async () => {
    let pause: (() => Promise<void>) | null = null;
    const inner = injectFetch(() => hub.app);
    const c = await createDevice({
      fetch: async (url, init) => {
        if (url.endsWith('/api/hub/latest') && pause) await pause();
        return inner(url, init);
      },
    });
    await connect(a, 'PC A');
    await createNode(a, 'From A');
    await push(a);
    await connect(c, 'PC C');
    await pull(c);
    await createNode(a, 'Newer');
    await push(a);

    pause = async () => {
      await createNode(c, 'Typed meanwhile');
    };
    const res = await pull(c);
    expect(res.status).toBe(409);
    expect(res.body.error.reason).toBe('SYNC_LOCAL_CHANGES');
    expect(await titles(c)).toEqual(['From A', 'Typed meanwhile']);
    await c.close();
  });

  it('data that is exactly the hub’s newest version counts as synced', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'Same');
    await push(a);
    replaceWithSnapshot(b.db, readSnapshot(a.db)); // e.g. restored from a backup
    const s = connected((await connect(b, 'PC B')).body);
    expect(s).toMatchObject({ localChanged: false });
    expect(s.synced?.version).toBe(1);
  });

  it('disconnecting forgets the hub and keeps the local copy', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'Stays');
    await a.request('DELETE', '/api/sync');
    expect(a.db.prepare('SELECT COUNT(*) AS n FROM sync_state').get()).toEqual({ n: 0 });
    expect(await titles(a)).toEqual(['Stays']);
  });

  it('a hub error without a reason is a state, not a failed status', async () => {
    const broken = await createDevice({
      fetch: () =>
        Promise.resolve(
          new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'x' } }), {
            status: 500,
          }),
        ),
    });
    broken.db
      .prepare(
        "INSERT INTO sync_state (id, hub_url, device_name, token, updated_at) VALUES (1, 'http://h', 'X', 't', 1)",
      )
      .run();
    const res = await broken.request<SyncStatus>('GET', '/api/sync/status');
    expect(res.status).toBe(200);
    expect(connected(res.body).problem).toBe('HUB_ERROR');
    await broken.close();
  });

  it('refuses a pull in a format this version can’t read', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'X');
    await push(a);
    hub.db.prepare("UPDATE hub_versions SET format = 'km-snapshot/99'").run();
    const raw = hub.db.prepare('SELECT snapshot FROM hub_versions').get() as {
      snapshot: Uint8Array;
    };
    const { gunzipSync, gzipSync } = await import('node:zlib');
    const json = gunzipSync(raw.snapshot).toString().replace('km-snapshot/1', 'km-snapshot/99');
    hub.db.prepare('UPDATE hub_versions SET snapshot = ?').run(gzipSync(json));
    await connect(b, 'PC B');
    const res = await pull(b);
    expect(res.status).toBe(502);
    expect(res.body.error.reason).toBe('HUB_INCOMPATIBLE');
  });

  it('a push based on a version number the hub reused for other data is refused', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'X');
    await push(a);
    hub.db.prepare("UPDATE hub_versions SET hash = 'other'").run(); // a restored hub
    await createNode(a, 'Y');
    const res = await push(a);
    expect(res.status).toBe(409);
    expect(res.body.error.reason).toBe('SYNC_BEHIND');
  });

  it('a pull-only device (the phone) pulls but never pushes', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'For the phone');
    await push(a);
    const calls: string[] = [];
    const phone = await createDevice({
      fetch: (url, init) => {
        calls.push(` `);
        return fetch(url, init);
      },
      readOnly: true,
    });
    expect((await connect(phone, 'Phone')).status).toBe(200);
    expect((await pull(phone)).status).toBe(200);
    expect(await titles(phone)).toEqual(['For the phone']);
    calls.length = 0;
    const refused = await push(phone);
    expect(refused.status).toBe(403);
    expect(refused.body.error.reason).toBe('READ_ONLY');
    expect(calls).toEqual([]); // refused on the device: the hub never hears of it
    // Its own copy can't be edited either.
    expect((await phone.request('POST', '/api/nodes', { title: 'x' })).status).toBe(403);
    await phone.close();
  });

  it('a pull-only device never has changes of its own, so a pull never asks', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'One');
    await push(a);
    const phone = await createDevice({ fetch, readOnly: true });
    await connect(phone, 'Phone');
    await pull(phone);
    // Its copy differs anyway (say, a half-finished pull before an upgrade).
    phone.db.prepare("UPDATE nodes SET title = 'Drifted'").run();
    expect(connected(await status(phone)).localChanged).toBe(false);
    await createNode(a, 'Two');
    await push(a);
    const res = await pull(phone);
    expect(res.status).toBe(200);
    expect(await titles(phone)).toEqual(['One', 'Two']);
    await phone.close();
  });

  it('a server with a graph from before makes it the first version', async () => {
    const old = await createTestApp();
    replaceWithSnapshot(old.db, readSnapshot(a.db));
    await createNode(a, 'Old note');
    replaceWithSnapshot(old.db, readSnapshot(a.db));
    expect(seedFirstVersion(old.db)?.version).toBe(1);
    expect(seedFirstVersion(old.db)).toBeNull(); // only once
    await old.close();
  });

  it('a push based on a newer version than a device knows is refused, unless it is the same data', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'Same');
    await push(a); // v1
    // Another device with the same data and no baseline (it never synced).
    const same = await hub.app.inject({
      method: 'POST',
      url: '/api/hub/versions',
      payload: { baseVersion: null, snapshot: readSnapshot(a.db) },
    });
    expect(same.statusCode).toBe(200);
    expect(same.json<HubVersion>().version).toBe(1);
  });

  it('gives devices the level table', async () => {
    const res = await hub.request<{ levelConfig: { expPerNode: number } }>(
      'GET',
      '/api/hub/config',
    );
    expect(res.status).toBe(200);
    expect(res.body.levelConfig.expPerNode).toBe(10);
  });

  it("a device holds fields at the hub's bottlenecks once connected", async () => {
    await hub.close();
    hub = await createTestApp({
      levelConfig: levelConfigSchema.parse({
        levelThresholds: [10, 20],
        bottlenecks: [{ level: 1, content: 0, whys: 5, notes: 1 }],
      }),
    });
    const tag = (await a.request<{ id: string }>('POST', '/api/tags', { name: 'CPU' })).body;
    for (const title of ['A', 'B']) {
      await a.request('POST', '/api/nodes', { title, tagIds: [tag.id] });
    }
    await connect(a, 'PC A');
    const { body } = await a.request<ExpSnapshot>('GET', '/api/exp');
    expect(body.tags[0]).toMatchObject({
      level: 1,
      exp: 10,
      bottleneck: { words: 0, chains: 1, saved: 10 },
    });
  });
});

describe('idempotent push and status', () => {
  it('a push whose answer was lost: the retry and the status read as in sync', async () => {
    const inner = injectFetch(() => hub.app);
    let lose = true;
    const c = await createDevice({
      fetch: async (url, init) => {
        const res = await inner(url, init);
        if (lose && init.method === 'POST' && url.endsWith('/api/hub/versions')) {
          lose = false;
          throw new TypeError('connection reset'); // the hub stored it; the answer is gone
        }
        return res;
      },
    });
    await connect(c, 'PC C');
    await createNode(c, 'Once');
    const lost = await push(c);
    expect(lost.status).toBe(502);
    expect(lost.body.error.reason).toBe('HUB_UNREACHABLE');

    const retry = await push(c);
    expect(retry.status).toBe(200);
    expect(connected(retry.body)).toMatchObject({ localChanged: false });
    expect(connected(retry.body).synced?.version).toBe(1);
    expect(hub.db.prepare('SELECT COUNT(*) AS n FROM hub_versions').get()).toEqual({ n: 1 });
    await c.close();
  });

  it('after a lost answer, the status alone adopts the hub’s version', async () => {
    const inner = injectFetch(() => hub.app);
    let lose = true;
    const c = await createDevice({
      fetch: async (url, init) => {
        const res = await inner(url, init);
        if (lose && init.method === 'POST' && url.endsWith('/api/hub/versions')) {
          lose = false;
          throw new TypeError('connection reset');
        }
        return res;
      },
    });
    await connect(c, 'PC C');
    await createNode(c, 'Once');
    await push(c);
    const s = connected(await status(c));
    expect(s).toMatchObject({ localChanged: false, problem: null });
    expect(s.synced?.version).toBe(1);
    await c.close();
  });

  it('a device whose data equals a newer hub version counts as synced', async () => {
    await connect(a, 'PC A');
    await connect(b, 'PC B');
    await createNode(a, 'One');
    await push(a); // v1
    await pull(b);
    await createNode(a, 'Two');
    await push(a); // v2
    replaceWithSnapshot(b.db, readSnapshot(a.db)); // b got v2's data another way
    const s = connected(await status(b));
    expect(s).toMatchObject({ localChanged: false });
    expect(s.synced?.version).toBe(2);
  });

  it('a push reports an edit that landed while the hub answered', async () => {
    const inner = injectFetch(() => hub.app);
    let pause: (() => Promise<void>) | null = null;
    const c = await createDevice({
      fetch: async (url, init) => {
        if (init.method === 'POST' && url.endsWith('/api/hub/versions') && pause) {
          const p = pause;
          pause = null;
          await p();
        }
        return inner(url, init);
      },
    });
    await connect(c, 'PC C');
    await createNode(c, 'Pushed');
    pause = async () => {
      await createNode(c, 'Typed meanwhile');
    };
    const res = await push(c);
    expect(res.status).toBe(200);
    expect(connected(res.body)).toMatchObject({ localChanged: true });
    expect(connected(await status(c))).toMatchObject({ localChanged: true });
    await c.close();
  });

  it('notices a delete in the same millisecond as the last write (fixed clock)', async () => {
    await connect(a, 'PC A');
    const node = await createNode(a, 'Gone soon');
    await push(a);
    expect(connected(await status(a)).localChanged).toBe(false);
    // The test clock doesn't move: the delete has the node's own timestamp.
    await a.request('DELETE', `/api/nodes/${node.id}`);
    expect(connected(await status(a)).localChanged).toBe(true);
  });
});

describe('sending the copy to another hub', () => {
  const OTHER_URL = 'http://other.test:4317';
  let other: Hub;
  let phone: Device;

  beforeEach(async () => {
    other = await createTestApp({ allowedHosts: ['other.test'] });
    const toOther = injectFetch(() => other.app);
    phone = await createDevice({
      readOnly: true,
      fetch: (url, init) => (url.startsWith(OTHER_URL) ? toOther(url, init) : fetch(url, init)),
    });
    await connect(a, 'PC A');
    await createNode(a, 'Moves along');
    await push(a);
    await connect(phone, 'Phone');
    await pull(phone);
  });
  afterEach(async () => {
    await Promise.all([other.close(), phone.close()]);
  });

  const send = (hubUrl = OTHER_URL, over: Pick<HubVersion, 'version' | 'hash'> | null = null) =>
    phone.request<SyncExportResult & ApiErrorBody>('POST', '/api/sync/export', { hubUrl, over });
  const shown = async (h: Hub) => {
    const head = await headOf(h);
    return head && { version: head.version, hash: head.hash };
  };
  const headOf = async (h: Hub) =>
    (await h.request<{ head: HubVersion | null }>('GET', '/api/hub/head')).body.head;

  it('the phone fills an empty hub; its link and copy stay as they were', async () => {
    const before = await status(phone);
    const sent = await send();
    expect(sent.status).toBe(200);
    expect(sent.body.version).toMatchObject({ version: 1, deviceName: 'Phone' });
    expect((await headOf(other))?.hash).toBe((await headOf(hub))?.hash);
    expect(await status(phone)).toEqual(before);
    // Again: the same data is already there, nothing new is kept.
    expect((await send()).body.version.version).toBe(1);

    // Another device then pulls it from the new hub, and the phone can switch to it.
    const c = await createDevice({ fetch: injectFetch(() => other.app) });
    await c.request('POST', '/api/sync/connect', { hubUrl: OTHER_URL, deviceName: 'PC C' });
    await pull(c);
    expect(await titles(c)).toEqual(['Moves along']);
    await c.close();
    await phone.request('POST', '/api/sync/connect', { hubUrl: OTHER_URL, deviceName: 'Phone' });
    expect(connected(await status(phone)).synced?.version).toBe(1);
  });

  it('asks before going over other data there, which stays in the history', async () => {
    await b.request('POST', '/api/nodes', { title: 'Already there' });
    const snapshot = readSnapshot(b.db);
    await other.request('POST', '/api/hub/versions', { baseVersion: null, snapshot });
    const refused = await send();
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({
      reason: 'SYNC_BEHIND',
      details: { head: { version: 1 } },
    });
    expect((await headOf(other))?.version).toBe(1);
    const agreed = await shown(other);

    // Someone pushes meanwhile: the answer was about version 1, so it asks again.
    await b.request('POST', '/api/nodes', { title: 'Later' });
    const later = readSnapshot(b.db);
    await other.request('POST', '/api/hub/versions', { baseVersion: 1, snapshot: later });
    expect((await send(OTHER_URL, agreed)).body.error.reason).toBe('SYNC_BEHIND');

    expect((await send(OTHER_URL, await shown(other))).body.version.version).toBe(3);
    const kept = (await other.request<HubVersionList>('GET', '/api/hub/versions')).body.versions;
    expect(kept.map((v) => v.version)).toEqual([3, 2, 1]);
  });

  it('never puts an old copy over the hub it is linked to, whatever its address', async () => {
    await createNode(a, 'Newer');
    await push(a);
    for (const address of [`${HUB_URL}/`, 'http://HUB.test:4317', 'http://100.64.0.1:4317']) {
      const refused = await send(address, await shown(hub));
      expect(refused.status).toBe(409);
      expect(refused.body.error.reason).toBe('EXPORT_SAME_HUB');
    }
    expect((await headOf(hub))?.version).toBe(2);
  });

  it('works while the old hub is gone, and after disconnecting', async () => {
    phone.db.prepare("UPDATE sync_state SET hub_url = 'http://unreachable:1'").run();
    expect((await send()).status).toBe(200);
    await phone.request('DELETE', '/api/sync');
    expect((await send()).status).toBe(200);
  });

  it('says when there is nothing to send, no hub there, or a bad address', async () => {
    const empty = await createDevice({ fetch, readOnly: true });
    const res = await empty.request<ApiErrorBody>('POST', '/api/sync/export', {
      hubUrl: OTHER_URL,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.reason).toBe('EXPORT_EMPTY');
    await empty.close();
    expect((await send('http://unreachable:1')).body.error.reason).toBe('HUB_UNREACHABLE');
    expect((await send('other.test')).status).toBe(400);
  });
});

describe('hub version history', () => {
  const pushTitles = async (...list: string[]) => {
    await connect(a, 'PC A');
    for (const title of list) {
      await createNode(a, title);
      await push(a);
    }
  };

  it('lists the kept versions, newest first, without the data', async () => {
    await pushTitles('One', 'Two');
    const res = await hub.app.inject({ method: 'GET', url: '/api/hub/versions' });
    expect(res.statusCode).toBe(200);
    const { versions } = res.json<HubVersionList>();
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
    expect(versions[0]).toMatchObject({ deviceName: 'PC A' });
    expect(versions[0]?.sizeBytes).toBeGreaterThan(0);
    expect(versions[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('sends one version’s snapshot, gzipped as stored when asked', async () => {
    await pushTitles('One', 'Two');
    const list = (
      await hub.app.inject({ method: 'GET', url: '/api/hub/versions' })
    ).json<HubVersionList>();
    const v1 = list.versions.find((v) => v.version === 1);
    const plain = await hub.app.inject({ method: 'GET', url: '/api/hub/versions/1' });
    expect(plain.statusCode).toBe(200);
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(snapshotHash(plain.body)).toBe(v1?.hash);

    const zipped = await hub.app.inject({
      method: 'GET',
      url: '/api/hub/versions/1',
      headers: { 'accept-encoding': 'gzip' },
    });
    expect(zipped.headers['content-encoding']).toBe('gzip');
    const stored = hub.db.prepare('SELECT snapshot FROM hub_versions WHERE version = 1').get() as {
      snapshot: Uint8Array;
    };
    expect(Buffer.compare(zipped.rawPayload, Buffer.from(stored.snapshot))).toBe(0);
    expect(gunzipSync(zipped.rawPayload).toString('utf8')).toBe(plain.body);
  });

  it('says when a version is not kept (or not a number)', async () => {
    await pushTitles('One');
    const gone = await hub.app.inject({ method: 'GET', url: '/api/hub/versions/99' });
    expect(gone.statusCode).toBe(404);
    expect(gone.json<ApiErrorBody>().error.reason).toBe('HUB_VERSION_GONE');
    const bad = await hub.app.inject({ method: 'GET', url: '/api/hub/versions/abc' });
    expect(bad.statusCode).toBe(400);
  });
});

describe('restoring a hub version', () => {
  const restore = (t: Device, version: number, force = false) =>
    t.request<SyncStatus & ApiErrorBody>('POST', '/api/sync/restore', { version, force });

  it('lists the hub’s versions on the device', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'One');
    await push(a);
    const res = await a.request<HubVersionList>('GET', '/api/sync/versions');
    expect(res.status).toBe(200);
    expect(res.body.versions.map((v) => v.version)).toEqual([1]);
  });

  it('replaces this device’s data; a plain push makes it the newest version', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'One');
    await push(a); // v1
    await createNode(a, 'Two');
    await push(a); // v2

    const res = await restore(a, 1);
    expect(res.status).toBe(200);
    expect(await titles(a)).toEqual(['One']);
    const s = connected(res.body);
    expect(s).toMatchObject({ localChanged: true });
    expect(s.synced?.version).toBe(2); // the hub's newest: a push needs no force
    expect(connected(await status(a))).toMatchObject({ localChanged: true });

    const pushed = await push(a);
    expect(pushed.status).toBe(200);
    expect(connected(pushed.body).synced?.version).toBe(3);
    await connect(b, 'PC B');
    await pull(b);
    expect(await titles(b)).toEqual(['One']);
  });

  it('asks first before replacing unpushed changes', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'One');
    await push(a); // v1
    await createNode(a, 'Two');
    await push(a); // v2
    await createNode(a, 'Not pushed');

    const refused = await restore(a, 1);
    expect(refused.status).toBe(409);
    expect(refused.body.error.reason).toBe('SYNC_LOCAL_CHANGES');
    expect(await titles(a)).toEqual(['Not pushed', 'One', 'Two']);

    expect((await restore(a, 1, true)).status).toBe(200);
    expect(await titles(a)).toEqual(['One']);
  });

  it('a version the hub no longer keeps says so', async () => {
    await connect(a, 'PC A');
    for (const title of ['1', '2', '3', '4']) {
      await createNode(a, title);
      await push(a);
    }
    const res = await restore(a, 1); // keepVersions is 3
    // A hub-side answer, as when it goes between the list and the fetch.
    expect(res.status).toBe(502);
    expect(res.body.error.reason).toBe('HUB_VERSION_GONE');
  });

  it('is refused on a pull-only device (the phone)', async () => {
    await connect(a, 'PC A');
    await createNode(a, 'One');
    await push(a);
    const phone = await createDevice({ fetch, readOnly: true });
    await connect(phone, 'Phone');
    const res = await restore(phone, 1);
    expect(res.status).toBe(403);
    expect(res.body.error.reason).toBe('READ_ONLY');
    await phone.close();
  });
});

describe('renames and pushes', () => {
  it('a push carries a rename into the links of other notes first', async () => {
    const redis = await createNode(a, 'Redis');
    const other = await createNode(a, 'Other', 'See [[Redis]].');
    await connect(a, 'PC A');
    await push(a);
    // Renamed, and pushed while its page is still open (links not settled yet).
    await a.request('PATCH', `/api/nodes/${redis.id}`, { title: 'Redis server' });
    const pushed = connected((await push(a)).body);
    expect(pushed.localChanged).toBe(false);
    await connect(b, 'PC B');
    await pull(b);
    const text = (await b.request<GraphNode>('GET', `/api/nodes/${other.id}`)).body.content;
    expect(text).toBe('See [[Redis server]].');
  });
});

describe('a status that overlaps other sync work', () => {
  it('does not report the state from before a push', async () => {
    let hold: Promise<void> | null = null;
    const c = await createDevice({
      fetch: async (url, init) => {
        const res = await fetch(url, init);
        if (url.endsWith('/head') && hold) await hold;
        return res;
      },
    });
    await connect(c, 'PC C');
    await createNode(c, 'One');
    await push(c); // v1
    await createNode(c, 'Two');
    let release = (): void => undefined;
    hold = new Promise((resolve) => {
      release = resolve;
    });
    const late = status(c); // the hub answers v1, but late
    await push(c); // v2
    release();
    expect(connected(await late)).toMatchObject({
      localChanged: false,
      synced: { version: 2 },
      hub: { version: 2 },
    });
    await c.close();
  });
});
