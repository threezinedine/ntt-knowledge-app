import {
  levelConfigSchema,
  type ExpSnapshot,
  type GraphNode,
  type NodeExp,
  type Tag,
} from '@km/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../testing/testApp.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp({
    levelConfig: levelConfigSchema.parse({
      expPerNode: 10,
      wordsPerExp: 2,
      maxContentExpPerNode: 3,
      expPerWhy: 1,
      maxWhysExpPerNode: 10,
      expPerLink: 2,
      maxLinksExpPerNode: 5,
      levelThresholds: [20, 40],
    }),
  });
});
afterEach(async () => {
  await t.close();
});

const tag = async (name: string, parentId: string | null = null) =>
  (await t.request<Tag>('POST', '/api/tags', { name, parentId })).body;
const node = async (title: string, tagIds: string[], content = '') =>
  (await t.request<GraphNode>('POST', '/api/nodes', { title, tagIds, content })).body;
const exp = async () => (await t.request<ExpSnapshot>('GET', '/api/exp')).body;
const of = (snapshot: ExpSnapshot, tagId: string) => snapshot.tags.find((x) => x.tagId === tagId);

describe('GET /api/exp', () => {
  it('holds a field at a bottleneck of the stored table until it is deep enough', async () => {
    await t.close();
    t = await createTestApp({
      levelConfig: levelConfigSchema.parse({
        levelThresholds: [20, 40],
        wordsPerExp: 1,
        bottlenecks: [{ level: 1, content: 2, whys: 10, notes: 2 }],
      }),
    });
    const cpu = await tag('CPU');
    const a = await node('A', [cpu.id], 'one two three');
    const b = await node('B', [cpu.id], 'one');
    await node('C', [cpu.id]);
    await node('D', [cpu.id]);
    expect(of(await exp(), cpu.id)).toMatchObject({
      exp: 20,
      level: 1,
      bottleneck: { words: 0, wordNotes: 0, chains: 2, chainNotes: 2, saved: 24 },
    });
    const why = { whys: [{ question: 'a', answer: 'yes', children: [] }] };
    await t.request('POST', `/api/nodes/${a.id}/whys`, why);
    await t.request('POST', `/api/nodes/${a.id}/whys`, why); // the same note: counts no further
    expect(of(await exp(), cpu.id)?.bottleneck).toMatchObject({ chains: 1, saved: 34 });
    await t.request('POST', `/api/nodes/${b.id}/whys`, why);
    expect(of(await exp(), cpu.id)).toMatchObject({ exp: 59, level: 3, bottleneck: null });
  });

  it('gives each tag EXP from its nodes and rolls it up to the parents', async () => {
    const computer = await tag('Computer');
    const cpu = await tag('CPU', computer.id);
    const gpu = await tag('GPU', computer.id);
    await node('Pipelines', [cpu.id], 'one two three four'); // 10 + 2
    await node('Shaders', [gpu.id]); // 10

    const snapshot = await exp();
    expect(snapshot.maxLevel).toBe(3);
    expect(of(snapshot, cpu.id)).toMatchObject({ exp: 12, nodeCount: 1, level: 1 });
    expect(of(snapshot, gpu.id)).toMatchObject({ exp: 10, level: 1, nextLevelExp: 20 });
    expect(of(snapshot, computer.id)).toEqual({
      tagId: computer.id,
      exp: 22,
      nodeCount: 2,
      level: 2,
      levelStartExp: 20,
      bottleneck: null,
      nextLevelExp: 40,
    });
  });

  it('follows edits, untagging and deletes', async () => {
    const cpu = await tag('CPU');
    const n = await node('N', [cpu.id]);
    await t.request('PATCH', `/api/nodes/${n.id}`, { content: 'a b c d e f g h' }); // bonus capped at 3
    expect(of(await exp(), cpu.id)?.exp).toBe(13);

    await t.request('DELETE', `/api/nodes/${n.id}/tags/${cpu.id}`);
    expect(of(await exp(), cpu.id)?.exp).toBe(0);

    await t.request('PUT', `/api/nodes/${n.id}/tags/${cpu.id}`);
    await t.request('DELETE', `/api/nodes/${n.id}`);
    expect(of(await exp(), cpu.id)).toMatchObject({ exp: 0, nodeCount: 0 });
  });

  it('adds answered 5 Whys, doubling per level and capped per node', async () => {
    const cpu = await tag('CPU');
    const n = await node('N', [cpu.id]);
    const q = (question: string, answer: string, children: unknown[] = []) => ({
      question,
      answer,
      children,
    });
    // expPerWhy 1: depth 1 → 1, 2 → 2, 3 → 4; the unanswered one earns 0.
    const created = await t.request<{ id: string }>('POST', `/api/nodes/${n.id}/whys`, {
      whys: [q('a', 'yes', [q('b', 'yes', [q('c', 'yes')]), q('d', '')])],
    });
    expect(created.status).toBe(201);
    expect(of(await exp(), cpu.id)?.exp).toBe(10 + 1 + 2 + 4);

    // A second session adds up, to the cap of 10.
    await t.request('POST', `/api/nodes/${n.id}/whys`, { whys: [q('e', 'yes', [q('f', 'yes')])] });
    expect(of(await exp(), cpu.id)?.exp).toBe(10 + 10);

    await t.request('DELETE', `/api/whys/${created.body.id}`);
    expect(of(await exp(), cpu.id)?.exp).toBe(10 + 1 + 2);

    await t.request('DELETE', `/api/nodes/${n.id}`);
    expect(of(await exp(), cpu.id)?.exp).toBe(0);
  });

  it('follows answers filled in and cleared by PATCH', async () => {
    const cpu = await tag('CPU');
    const n = await node('N', [cpu.id]);
    const q = (question: string, answer: string, children: unknown[] = []) => ({
      question,
      answer,
      children,
    });
    const session = await t.request<{ id: string }>('POST', `/api/nodes/${n.id}/whys`, {
      whys: [q('a', 'yes', [q('b', '')])],
    });
    expect(of(await exp(), cpu.id)?.exp).toBe(10 + 1);

    await t.request('PATCH', `/api/whys/${session.body.id}`, {
      whys: [q('a', 'yes', [q('b', 'now answered')])],
    });
    expect(of(await exp(), cpu.id)?.exp).toBe(10 + 1 + 2);

    await t.request('PATCH', `/api/whys/${session.body.id}`, {
      whys: [q('a', '   ', [q('b', 'now answered')])],
    });
    expect(of(await exp(), cpu.id)?.exp).toBe(10 + 2);
  });

  it('adds EXP for each other note it is linked to, once each, capped', async () => {
    const cpu = await tag('CPU');
    const gpu = await tag('GPU');
    const a = await node('A', [cpu.id]);
    const b = await node('B', [gpu.id]);
    const link = async (from: string, to: string, name: string) =>
      (await t.request<{ id: string }>('POST', '/api/edges', { fromId: from, toId: to, name }))
        .body;
    const first = await link(a.id, b.id, 'USES');
    // Both ends earn (2 each here).
    expect(of(await exp(), cpu.id)?.exp).toBe(10 + 2);
    expect(of(await exp(), gpu.id)?.exp).toBe(10 + 2);
    // A second link to the same note, or one to itself, adds nothing.
    await link(b.id, a.id, 'HELPS');
    await link(a.id, a.id, 'SELF');
    expect(of(await exp(), cpu.id)?.exp).toBe(10 + 2);
    // Capped at 5.
    const others = [await node('C', []), await node('D', [])];
    for (const other of others) await link(a.id, other.id, 'USES');
    expect(of(await exp(), cpu.id)?.exp).toBe(10 + 5);
    for (const other of others) await t.request('DELETE', `/api/nodes/${other.id}`);
    expect(of(await exp(), cpu.id)?.exp).toBe(10 + 2);
    await t.request('DELETE', `/api/edges/${first.id}`); // the other one still joins them
    expect(of(await exp(), gpu.id)?.exp).toBe(10 + 2);
  });

  it('has no way to change the level table', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      expect((await t.request(method, '/api/exp', {})).status).toBe(404);
    }
  });
});

describe('GET /api/exp/nodes', () => {
  it('gives every live node its own EXP and tags, whether tagged or not', async () => {
    const cpu = await tag('CPU');
    const tagged = await node('Tagged', [cpu.id], 'one two three four'); // 10 + 2
    const plain = await node('Plain', []); // 10
    const gone = await node('Gone', []);
    await t.request('DELETE', `/api/nodes/${gone.id}`);

    const res = await t.request<NodeExp[]>('GET', '/api/exp/nodes');
    expect(res.status).toBe(200);
    const byId = new Map(res.body.map((n) => [n.id, n]));
    expect(byId.get(tagged.id)).toEqual({ id: tagged.id, exp: 12, tagIds: [cpu.id] });
    expect(byId.get(plain.id)).toEqual({ id: plain.id, exp: 10, tagIds: [] });
    expect(byId.has(gone.id)).toBe(false);
  });
});
