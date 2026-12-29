import type { ApiErrorBody, Edge, GraphNode, NodeEdges, NodeSearchHit } from '@km/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../testing/testApp.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

const createNode = async (title: string, extra: Record<string, unknown> = {}) => {
  const res = await t.request<GraphNode>('POST', '/api/nodes', { title, ...extra });
  expect(res.status).toBe(201);
  return res.body;
};

describe('nodes API', () => {
  it('creates a node with defaults and reads it back', async () => {
    const node = await createNode('First');
    expect(node).toMatchObject({
      title: 'First',
      content: '',
      props: {},
      position: null,
    });

    const fetched = await t.request<GraphNode>('GET', `/api/nodes/${node.id}`);
    expect(fetched.body).toEqual(node);
  });

  it('round-trips nested JSON props and positions', async () => {
    const props = { tags: ['x'], score: 3.5, nested: { ok: true } };
    const node = await createNode('Props', { props, position: { x: 10, y: -20 } });
    const fetched = await t.request<GraphNode>('GET', `/api/nodes/${node.id}`);
    expect(fetched.body.props).toEqual(props);
    expect(fetched.body.position).toEqual({ x: 10, y: -20 });
  });

  it('patches only provided fields and bumps updatedAt', async () => {
    const node = await createNode('Old', { content: 'body' });
    t.tick(1000);
    const res = await t.request<GraphNode>('PATCH', `/api/nodes/${node.id}`, { title: 'New' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ title: 'New', content: 'body', createdAt: node.createdAt });
    expect(res.body.updatedAt).toBe(node.updatedAt + 1000);
  });

  it('clears position with explicit null', async () => {
    const node = await createNode('Pos', { position: { x: 1, y: 2 } });
    const res = await t.request<GraphNode>('PATCH', `/api/nodes/${node.id}`, { position: null });
    expect(res.body.position).toBeNull();
  });

  it('searches titles and text: titles first, then by last edit, quoting the text', async () => {
    await createNode('Graph theory');
    await createNode('100% done');
    t.tick();
    await createNode('Maps', { content: 'Old: a graph too.' });
    t.tick();
    const maps = await createNode('Bản đồ', { content: 'Con đường là một **graph**.' });
    t.tick();
    const gone = await createNode('Graph, deleted');
    await t.request('DELETE', `/api/nodes/${gone.id}`);
    const search = async (q: string, more = '') =>
      (
        await t.request<NodeSearchHit[]>(
          'GET',
          `/api/nodes/search?q=${encodeURIComponent(q)}${more}`,
        )
      ).body;

    const graph = await search('GRAPH');
    expect(graph.map((n) => n.title)).toEqual(['Graph theory', 'Bản đồ', 'Maps']);
    expect(graph[0]?.snippet).toBeNull();
    expect(graph[1]).toEqual({
      id: maps.id,
      title: 'Bản đồ',
      shortTitle: null,
      showShort: false,
      snippet: { before: 'Con đường là một **', match: 'graph', after: '**.' },
    });
    // A limit never costs an older title match its place.
    expect((await search('graph', '&limit=1')).map((n) => n.title)).toEqual(['Graph theory']);

    expect((await search('duong')).map((n) => n.title)).toEqual(['Bản đồ']);
    expect((await search('%')).map((n) => n.title)).toEqual(['100% done']);
    expect((await t.request('GET', '/api/nodes/search?q=%20')).status).toBe(400);
    expect((await t.request('GET', '/api/nodes?q=graph')).status).toBe(400);
  });

  it('has no types, and leaves an old one in the database alone', async () => {
    const node = await createNode('CPU');
    expect(node).not.toHaveProperty('type');
    const stored = () => t.db.prepare('SELECT type FROM nodes').get();
    expect(stored()).toEqual({ type: 'note' });
    // From before types were removed: an edit changes only what it names.
    t.db.prepare("UPDATE nodes SET type = 'concept'").run();
    await t.request('PATCH', `/api/nodes/${node.id}`, { title: 'The CPU' });
    expect(stored()).toEqual({ type: 'concept' });
    const res = await t.request('PATCH', `/api/nodes/${node.id}`, { type: 'x' });
    expect(res.status).toBe(400);
  });

  it('lists most recently updated first', async () => {
    const a = await createNode('A');
    t.tick();
    await createNode('B');
    t.tick();
    await t.request('PATCH', `/api/nodes/${a.id}`, { content: 'touched' });

    const res = await t.request<GraphNode[]>('GET', '/api/nodes');
    expect(res.body.map((n) => n.title)).toEqual(['A', 'B']);
  });

  it('rejects invalid input with a structured 400', async () => {
    const res = await t.request<ApiErrorBody>('POST', '/api/nodes', { title: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');

    const unknownKey = await t.request<ApiErrorBody>('POST', '/api/nodes', {
      title: 'x',
      bogus: 1,
    });
    expect(unknownKey.status).toBe(400);
  });

  it('returns 400 for a malformed id and 404 for a missing one', async () => {
    expect((await t.request('GET', '/api/nodes/not-a-uuid')).status).toBe(400);
    const missing = await t.request<ApiErrorBody>(
      'GET',
      '/api/nodes/01900000-0000-7000-8000-000000000000',
    );
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });

  it('soft-deletes a node and cascades to its edges', async () => {
    const a = await createNode('A');
    const b = await createNode('B');
    await t.request<Edge>('POST', '/api/edges', { fromId: a.id, toId: b.id, name: 'LINKS' });

    expect((await t.request('DELETE', `/api/nodes/${a.id}`)).status).toBe(204);
    expect((await t.request('GET', `/api/nodes/${a.id}`)).status).toBe(404);
    expect((await t.request('DELETE', `/api/nodes/${a.id}`)).status).toBe(404);

    const bEdges = await t.request<NodeEdges>('GET', `/api/nodes/${b.id}/edges`);
    expect(bEdges.body.incoming).toEqual([]);
    const graph = await t.request<{ nodes: unknown[]; edges: unknown[] }>('GET', '/api/graph');
    expect(graph.body.nodes).toHaveLength(1);
    expect(graph.body.edges).toHaveLength(0);
  });

  it('the task endpoints are gone', async () => {
    const a = await createNode('A');
    expect((await t.request('GET', `/api/nodes/${a.id}/tasks`)).status).toBe(404);
    expect((await t.request('POST', '/api/tasks', { nodeId: a.id, title: 'x' })).status).toBe(404);
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const res = await t.request<ApiErrorBody>('GET', '/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('PATCH /api/nodes/positions', () => {
  it('moves several nodes at once, without touching their content timestamps', async () => {
    const a = await createNode('A', { position: { x: 0, y: 0 } });
    const b = await createNode('B');
    t.tick(10);
    const res = await t.request('PATCH', '/api/nodes/positions', {
      items: [
        { id: a.id, position: { x: 5, y: 6 } },
        { id: b.id, position: { x: -1, y: 2 } },
      ],
    });
    expect(res.status).toBe(204);
    const after = await t.request<GraphNode>('GET', `/api/nodes/${a.id}`);
    expect(after.body.position).toEqual({ x: 5, y: 6 });
    expect(after.body.updatedAt).toBe(a.updatedAt);
    expect((await t.request<GraphNode>('GET', `/api/nodes/${b.id}`)).body.position).toEqual({
      x: -1,
      y: 2,
    });
  });

  it('skips a node deleted meanwhile and moves the others', async () => {
    const a = await createNode('A', { position: { x: 0, y: 0 } });
    const gone = await createNode('Gone', { position: { x: 0, y: 0 } });
    await t.request('DELETE', `/api/nodes/${gone.id}`);
    const res = await t.request('PATCH', '/api/nodes/positions', {
      items: [
        { id: gone.id, position: { x: 1, y: 1 } },
        { id: a.id, position: { x: 9, y: 9 } },
      ],
    });
    expect(res.status).toBe(204);
    expect((await t.request<GraphNode>('GET', `/api/nodes/${a.id}`)).body.position).toEqual({
      x: 9,
      y: 9,
    });
  });

  it('validates the body', async () => {
    expect((await t.request('PATCH', '/api/nodes/positions', { items: [] })).status).toBe(400);
    expect((await t.request('PATCH', '/api/nodes/positions', { items: [], extra: 1 })).status).toBe(
      400,
    );
    expect(
      (
        await t.request('PATCH', '/api/nodes/positions', {
          items: [{ id: 'nope', position: { x: 0, y: 0 } }],
        })
      ).status,
    ).toBe(400);
  });
});

describe('short names', () => {
  const FULL = 'Instruction Set Architecture';

  it('are kept beside the props, never in them', async () => {
    const isa = await createNode(FULL, { shortTitle: 'ISA', props: { year: 1964 } });
    expect(isa).toMatchObject({ shortTitle: 'ISA', showShort: false, props: { year: 1964 } });
    const patch = async (body: object) =>
      (await t.request<GraphNode>('PATCH', `/api/nodes/${isa.id}`, body)).body;
    expect(await patch({ showShort: true })).toMatchObject({ shortTitle: 'ISA', showShort: true });
    // Editing the props leaves the names alone, and the other way round.
    expect(await patch({ props: { a: 1 } })).toMatchObject({ shortTitle: 'ISA', props: { a: 1 } });
    expect(await patch({ shortTitle: null })).toMatchObject({ shortTitle: null, props: { a: 1 } });
    expect((await t.request('PATCH', `/api/nodes/${isa.id}`, { shortTitle: ' ' })).status).toBe(
      400,
    );
    const read = (await t.request<GraphNode>('GET', `/api/nodes/${isa.id}`)).body;
    expect(await patch({ shortTitle: null })).toEqual(read); // no-op: nothing written
  });

  it('are searched too; a match on the name not shown quotes it', async () => {
    const isa = await createNode(FULL, { shortTitle: 'ISA', content: 'A contract.' });
    const search = async (q: string) =>
      (
        await t.request<NodeSearchHit[]>('GET', `/api/nodes/search?q=${encodeURIComponent(q)}`)
      ).body.map((n) => n.snippet);
    expect(await search('architecture')).toEqual([null]);
    expect(await search('isa')).toEqual([{ before: '', match: 'ISA', after: '' }]);
    expect(await search('isa contract')).toEqual([{ before: 'A ', match: 'contract', after: '.' }]);
    await t.request('PATCH', `/api/nodes/${isa.id}`, { showShort: true });
    expect(await search('isa')).toEqual([null]);
    expect(await search('architecture')).toEqual([
      { before: 'Instruction Set ', match: 'Architecture', after: '' },
    ]);
  });
});
