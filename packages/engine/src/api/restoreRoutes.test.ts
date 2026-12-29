import type { Edge, GraphNode, GraphSnapshot, Tag, WhySession } from '@km/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../testing/testApp.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

const node = async (title: string, tagIds: string[] = []) =>
  (await t.request<GraphNode>('POST', '/api/nodes', { title, tagIds })).body;
const link = async (from: GraphNode, to: GraphNode, name = 'R') =>
  (await t.request<Edge>('POST', '/api/edges', { fromId: from.id, toId: to.id, name })).body;
const tag = async (name: string, parentId: string | null = null) =>
  (await t.request<Tag>('POST', '/api/tags', { name, parentId })).body;
const graph = async () => (await t.request<GraphSnapshot>('GET', '/api/graph')).body;
const remove = async (...ids: string[]) => {
  t.tick();
  expect((await t.request('POST', '/api/nodes/delete', { ids })).status).toBe(204);
};
const restore = async (what: object) => {
  t.tick();
  return t.request('POST', '/api/restore', what);
};

describe('POST /api/restore', () => {
  it('brings a note back with its links, tags and 5 Whys', async () => {
    const cpu = await tag('CPU');
    const a = await node('A', [cpu.id]);
    const b = await node('B');
    const edge = await link(a, b);
    await t.request('POST', `/api/nodes/${a.id}/whys`, {
      whys: [{ question: 'q', answer: 'a', children: [] }],
    });
    // Gone before the note was: stays gone.
    const old = await link(b, a, 'OLD');
    await t.request('DELETE', `/api/edges/${old.id}`);

    await remove(a.id);
    expect(await graph()).toMatchObject({ nodes: [{ id: b.id }], edges: [] });

    expect((await restore({ nodes: [a.id] })).status).toBe(204);
    const now = await graph();
    expect(now.nodes).toHaveLength(2);
    expect(now.edges.map((e) => e.id)).toEqual([edge.id]);
    const back = (await t.request<GraphNode>('GET', `/api/nodes/${a.id}`)).body;
    expect(back.tagIds).toEqual([cpu.id]);
    expect(back.updatedAt).toBeGreaterThan(a.updatedAt);
    const whys = await t.request<WhySession[]>('GET', `/api/nodes/${a.id}/whys`);
    expect(whys.body).toHaveLength(1);

    // Already there: nothing to do.
    expect((await restore({ nodes: [a.id] })).status).toBe(204);
  });

  it('several notes come back with the links between them, together or one by one', async () => {
    const [a, b, c] = [await node('A'), await node('B'), await node('C')];
    await link(a, b);
    await link(b, c);
    await remove(a.id, b.id, crypto.randomUUID()); // unknown ones are skipped
    expect((await graph()).edges).toHaveLength(0);
    await restore({ nodes: [a.id, b.id] });
    expect((await graph()).edges).toHaveLength(2);

    await remove(a.id);
    await remove(b.id);
    await restore({ nodes: [b.id] });
    expect((await graph()).edges).toHaveLength(1); // a is still gone
    await restore({ nodes: [a.id] });
    expect((await graph()).edges).toHaveLength(2);
  });

  it('the order of the undos does not matter: links wait for their other end', async () => {
    const cpu = await tag('CPU');
    const [a, b] = [await node('A', [cpu.id]), await node('B')];
    const edge = await link(a, b);
    await remove(a.id);
    await remove(b.id);
    t.tick();
    await t.request('DELETE', `/api/tags/${cpu.id}`);
    // Oldest delete first.
    await restore({ nodes: [a.id] });
    await restore({ nodes: [b.id] });
    await restore({ tags: [cpu.id] });
    expect((await graph()).edges.map((e) => e.id)).toEqual([edge.id]);
    const tagsOf = async () =>
      (await t.request<GraphNode>('GET', `/api/nodes/${a.id}`)).body.tagIds;
    expect(await tagsOf()).toEqual([cpu.id]);

    // The tag first, then the note; undone tag first.
    t.tick();
    await t.request('DELETE', `/api/tags/${cpu.id}`);
    await remove(a.id);
    await restore({ tags: [cpu.id] });
    await restore({ nodes: [a.id] });
    expect(await tagsOf()).toEqual([cpu.id]);
  });

  it('review cards come back with their notes', async () => {
    const [a, b] = [await node('A'), await node('B')];
    const [low, high] = [a.id, b.id].sort();
    t.db
      .prepare(
        `INSERT INTO review_cards (id, kind, node_id, other_node_id, step, due_at, created_at, updated_at)
         VALUES (?, 'link', ?, ?, 2, 5, 1, 1)`,
      )
      .run(crypto.randomUUID(), low ?? '', high ?? '');
    const liveCards = () =>
      t.db.prepare('SELECT step FROM review_cards WHERE deleted_at IS NULL').all();
    await remove(a.id);
    await remove(b.id);
    expect(liveCards()).toHaveLength(0);
    await restore({ nodes: [a.id] });
    expect(liveCards()).toHaveLength(0);
    await restore({ nodes: [b.id] });
    expect(liveCards()).toHaveLength(1);
  });

  it('a tag whose parent is gone comes back at the top level', async () => {
    const root = await tag('Root');
    const cpu = await tag('CPU', root.id);
    await t.request('DELETE', `/api/tags/${cpu.id}`);
    await t.request('DELETE', `/api/tags/${root.id}`);
    await restore({ tags: [cpu.id] });
    const tags = (await t.request<Tag[]>('GET', '/api/tags')).body;
    expect(tags).toMatchObject([{ id: cpu.id, parentId: null }]);
  });

  it('deletes several links at once', async () => {
    const [a, b] = [await node('A'), await node('B')];
    const ids = [(await link(a, b, 'X')).id, (await link(a, b, 'Y')).id];
    const res = await t.request('POST', '/api/edges/delete', {
      ids: [...ids, crypto.randomUUID()],
    });
    expect(res.status).toBe(204);
    expect((await graph()).edges).toHaveLength(0);
    await restore({ edges: ids });
    expect((await graph()).edges).toHaveLength(2);
  });

  it('brings links back, unless the same one was drawn again', async () => {
    const [a, b] = [await node('A'), await node('B')];
    const edge = await link(a, b);
    await t.request('DELETE', `/api/edges/${edge.id}`);
    await restore({ edges: [edge.id] });
    expect((await graph()).edges).toMatchObject([{ id: edge.id }]);

    await t.request('DELETE', `/api/edges/${edge.id}`);
    const again = await link(a, b);
    expect((await restore({ edges: [edge.id] })).status).toBe(204);
    expect((await graph()).edges).toMatchObject([{ id: again.id }]);
  });

  it('brings a tag back on its notes; a taken name is a conflict', async () => {
    const root = await tag('Root');
    const cpu = await tag('CPU', root.id);
    const a = await node('A', [cpu.id]);
    t.tick();
    await t.request('DELETE', `/api/tags/${cpu.id}`);
    await restore({ tags: [cpu.id] });
    expect((await t.request<GraphNode>('GET', `/api/nodes/${a.id}`)).body.tagIds).toEqual([cpu.id]);

    await t.request('DELETE', `/api/tags/${cpu.id}`);
    await tag('CPU', root.id);
    expect((await restore({ tags: [cpu.id] })).status).toBe(409);
  });

  it('is all or nothing, and refused on a read-only device', async () => {
    const a = await node('A');
    await remove(a.id);
    expect((await restore({ nodes: [a.id], edges: [crypto.randomUUID()] })).status).toBe(404);
    expect((await graph()).nodes).toHaveLength(0);

    const phone = await createTestApp({ readOnly: true });
    expect((await phone.request('POST', '/api/restore', { nodes: [a.id] })).status).toBe(403);
    await phone.close();
  });
});
