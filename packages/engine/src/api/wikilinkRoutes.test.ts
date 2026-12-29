import {
  NODE_CONTENT_MAX,
  type GraphNode,
  type WikilinkPair,
  type WikilinkSyncResult,
} from '@km/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../testing/testApp.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

const node = async (title: string, content = '') =>
  (await t.request<GraphNode>('POST', '/api/nodes', { title, content })).body;
const content = async (id: string) =>
  (await t.request<GraphNode>('GET', `/api/nodes/${id}`)).body.content;
const sync = (id: string, created = false) =>
  t.request<WikilinkSyncResult>('POST', `/api/nodes/${id}/wikilinks`, { created });
const rename = (id: string, title: string) => t.request('PATCH', `/api/nodes/${id}`, { title });

describe('POST /api/nodes/:id/wikilinks', () => {
  it('a new node links its mentions in other nodes', async () => {
    const b = await node('Cache notes', 'We put redis in front. Redis is fast.');
    const redis = await node('Redis');
    const res = await sync(redis.id, true);
    expect(res.status).toBe(200);
    expect(res.body.changedIds).toEqual([b.id]);
    expect(await content(b.id)).toBe('We put [[Redis|redis]] in front. [[Redis]] is fast.');
    expect(await content(redis.id)).toBe('');
  });

  it("links other nodes' titles in its own content", async () => {
    await node('Kafka');
    await node('Redis');
    const b = await node('Notes', 'Kafka feeds Redis; Notes stays plain.');
    expect((await sync(b.id)).body.changedIds).toEqual([b.id]);
    expect(await content(b.id)).toBe('[[Kafka]] feeds [[Redis]]; Notes stays plain.');
  });

  it('a rename rewrites links to the old title, and links the new one', async () => {
    const redis = await node('Redis');
    const a = await node('A', 'See [[Redis]] and [[redis|the cache]].');
    const b = await node('B', 'Valkey is a fork.');
    await rename(redis.id, 'Valkey');
    const res = await sync(redis.id);
    expect(res.body.changedIds.sort()).toEqual([a.id, b.id].sort());
    expect(await content(a.id)).toBe('See [[Valkey]] and [[Valkey|the cache]].');
    expect(await content(b.id)).toBe('[[Valkey]] is a fork.');
  });

  it('keeps links to the old title when another node still has it', async () => {
    const first = await node('Redis');
    await node('Redis'); // a second one
    const a = await node('A', 'See [[Redis]].');
    await rename(first.id, 'Valkey');
    await sync(first.id);
    expect(await content(a.id)).toBe('See [[Redis]].');
  });

  it('changes nothing when the title stayed and nothing is mentioned', async () => {
    const a = await node('Alpha', 'plain text');
    await node('Beta', 'Alpha is mentioned here');
    // Title unchanged: other nodes are not rescanned for it.
    expect((await sync(a.id)).body.changedIds).toEqual([]);
  });

  it('does not link a node to another with the same title', async () => {
    await node('Redis', 'Redis twin');
    const b = await node('Redis', 'Redis here');
    expect((await sync(b.id, true)).body.changedIds).toEqual([]);
  });

  it('a rewrite is an ordinary edit: newer updated_at', async () => {
    const b = await node('B', 'about Kafka');
    const before = (await t.request<GraphNode>('GET', `/api/nodes/${b.id}`)).body.updatedAt;
    t.tick(1000);
    const kafka = await node('Kafka');
    await sync(kafka.id, true);
    const after = (await t.request<GraphNode>('GET', `/api/nodes/${b.id}`)).body.updatedAt;
    expect(after).toBeGreaterThan(before);
  });

  it('a rename onto a title another node has keeps the links as they are', async () => {
    const foo = await node('Foo');
    await node('Bar'); // links to "Bar" mean this one
    const a = await node('A', 'See [[Foo]].');
    await rename(foo.id, 'Bar');
    await sync(foo.id);
    expect(await content(a.id)).toBe('See [[Foo]].');
  });

  it('remembers a rename until links follow, also across a closed tab', async () => {
    const redis = await node('Redis');
    const a = await node('A', 'See [[Redis]].');
    await rename(redis.id, 'Valkey');
    await rename(redis.id, 'Valkey 2'); // the first old title is the one links have
    // The page never settled (tab closed); the next start does it.
    const res = await t.request<WikilinkSyncResult>('POST', '/api/wikilinks/pending');
    expect(res.body.changedIds).toEqual([a.id]);
    expect(await content(a.id)).toBe('See [[Valkey 2]].');
    // Done: nothing left.
    expect((await t.request<WikilinkSyncResult>('POST', '/api/wikilinks/pending')).body).toEqual({
      changedIds: [],
    });
  });

  it("a title [[...]] can't hold keeps the old one remembered for the next rename", async () => {
    const redis = await node('Redis');
    const a = await node('A', 'See [[Redis]].');
    await rename(redis.id, 'Redis [cache]');
    await sync(redis.id);
    expect(await content(a.id)).toBe('See [[Redis]].');
    await rename(redis.id, 'Redis cache');
    await sync(redis.id);
    expect(await content(a.id)).toBe('See [[Redis cache]].');
  });

  it('skips a rewrite that would make the content too long', async () => {
    const long = 'Kafka '.repeat(NODE_CONTENT_MAX / 6 - 1);
    const b = await node('B', long);
    const kafka = await node('Kafka');
    expect((await sync(kafka.id, true)).body.changedIds).toEqual([]);
    expect(await content(b.id)).toBe(long);
  });

  it('GET /api/wikilinks lists the links between nodes, deleted ones gone', async () => {
    const redis = await node('Redis');
    const kafka = await node('Kafka', 'Feeds [[Redis]] and [[Nope]].');
    const gone = await node('Gone', 'Uses [[Redis]].');
    await t.request('DELETE', `/api/nodes/${gone.id}`);
    const res = await t.request<WikilinkPair[]>('GET', '/api/wikilinks');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ fromId: kafka.id, toId: redis.id }]);
  });

  it('validates its input and the node', async () => {
    const a = await node('A');
    expect((await t.request('POST', `/api/nodes/${a.id}/wikilinks`, {})).status).toBe(400);
    expect((await sync(crypto.randomUUID())).status).toBe(404);
  });

  it('is refused on a read-only device', async () => {
    const ro = await createTestApp({ readOnly: true });
    const res = await ro.request('POST', `/api/nodes/${crypto.randomUUID()}/wikilinks`, {
      created: false,
    });
    expect(res.status).toBe(403);
    await ro.close();
  });
});

describe('short names and wikilinks', () => {
  const FULL = 'Instruction Set Architecture';
  const patch = (id: string, body: object) => t.request('PATCH', `/api/nodes/${id}`, body);

  it('a title that becomes the short name keeps its links, and the new title is linked', async () => {
    const isa = await node('ISA');
    const cpu = await node(
      'CPU',
      'Runs an [[ISA]]. An instruction set architecture is a contract.',
    );
    await patch(isa.id, { title: FULL, shortTitle: 'ISA' });
    await sync(isa.id);
    expect(await content(cpu.id)).toBe(
      `Runs an [[ISA]]. An [[${FULL}|instruction set architecture]] is a contract.`,
    );
    expect((await t.request<WikilinkPair[]>('GET', '/api/wikilinks')).body).toEqual([
      { fromId: cpu.id, toId: isa.id },
    ]);
  });

  it('a new short name is linked where it is written, and in a note of its own', async () => {
    const isa = await node(FULL, 'The ISA itself.');
    const cpu = await node('CPU', 'An ISA, not isa.');
    await patch(isa.id, { shortTitle: 'ISA' });
    expect((await sync(isa.id)).body.changedIds).toEqual([cpu.id]);
    expect(await content(cpu.id)).toBe('An [[ISA]], not isa.');
    const gpu = await node('GPU', 'Its ISA is hidden.');
    await sync(gpu.id);
    expect(await content(gpu.id)).toBe('Its [[ISA]] is hidden.');
  });

  it('changing or removing a short name rewrites its links', async () => {
    const isa = await node(FULL);
    await patch(isa.id, { shortTitle: 'IS' });
    await sync(isa.id);
    const cpu = await node('CPU', '[[IS]] and [[IS|the set]]');
    // Two edits before settling: the first name is the one in the links.
    await patch(isa.id, { shortTitle: 'ISAx' });
    await patch(isa.id, { shortTitle: 'ISA' });
    // The tab was closed: replayed at start-up.
    await t.request('POST', '/api/wikilinks/pending');
    expect(await content(cpu.id)).toBe('[[ISA]] and [[ISA|the set]]');
    await patch(isa.id, { shortTitle: null });
    await sync(isa.id);
    expect(await content(cpu.id)).toBe(`[[${FULL}]] and [[${FULL}|the set]]`);
  });

  it("renaming a note leaves links to another's short name alone", async () => {
    const isa = await node(FULL);
    await patch(isa.id, { shortTitle: 'ISA' });
    await sync(isa.id);
    const cpu = await node('CPU', '[[ISA]] and [[ISA|the contract]]');
    const twin = await node('ISA');
    await sync(twin.id, true);
    await patch(twin.id, { title: 'ISA history' });
    await sync(twin.id);
    expect(await content(cpu.id)).toBe('[[ISA]] and [[ISA|the contract]]');
  });

  it("a short name [[...]] can't hold: links get the title", async () => {
    const isa = await node(FULL);
    await patch(isa.id, { shortTitle: 'ISA' });
    await sync(isa.id);
    const cpu = await node('CPU', '[[ISA]]');
    await patch(isa.id, { shortTitle: 'ISA [v2]' });
    await sync(isa.id);
    expect(await content(cpu.id)).toBe(`[[${FULL}]]`);
  });

  it('a mention of a short name opens its note, though another is titled like it', async () => {
    await node('can');
    const can = await node('Controller Area Network');
    const car = await node('Car', 'Uses CAN.');
    await patch(can.id, { shortTitle: 'CAN' });
    await sync(can.id);
    expect(await content(car.id)).toBe('Uses [[CAN]].');
    expect((await t.request<WikilinkPair[]>('GET', '/api/wikilinks')).body).toEqual([
      { fromId: car.id, toId: can.id },
    ]);
  });

  it("leaves links alone that open another note's title", async () => {
    const isa = await node(FULL);
    await patch(isa.id, { shortTitle: 'ISA' });
    await sync(isa.id);
    await node('ISA');
    const cpu = await node('CPU', '[[ISA]]');
    await patch(isa.id, { shortTitle: 'I.S.A.' });
    await sync(isa.id);
    expect(await content(cpu.id)).toBe('[[ISA]]');
  });
});
