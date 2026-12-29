import { readFileSync } from 'node:fs';
import type { ApiErrorBody, Tag, Edge, GraphNode } from '@km/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../testing/testApp.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

describe('validation', () => {
  it('rejects null for non-nullable fields', async () => {
    const node = (await t.request<GraphNode>('POST', '/api/nodes', { title: 'x' })).body;
    expect((await t.request('PATCH', `/api/nodes/${node.id}`, { title: null })).status).toBe(400);
  });
});

describe('writes against deleted rows', () => {
  it('404s for PATCH on tombstoned node and edge', async () => {
    const a = (await t.request<GraphNode>('POST', '/api/nodes', { title: 'A' })).body;
    const b = (await t.request<GraphNode>('POST', '/api/nodes', { title: 'B' })).body;
    const edge = (
      await t.request<Edge>('POST', '/api/edges', { fromId: a.id, toId: b.id, name: 'R' })
    ).body;
    await t.request('DELETE', `/api/nodes/${a.id}`);

    expect((await t.request('PATCH', `/api/nodes/${a.id}`, { title: 'z' })).status).toBe(404);
    expect((await t.request('PATCH', `/api/edges/${edge.id}`, { name: 'Z' })).status).toBe(404);
    const list = (await t.request<GraphNode[]>('GET', '/api/nodes')).body;
    expect(list.map((n) => n.title)).toEqual(['B']);
  });
});

describe('ordering and patches', () => {
  it('dragging a node does not move it up the recently-edited list', async () => {
    const a = (await t.request<GraphNode>('POST', '/api/nodes', { title: 'A' })).body;
    t.tick();
    await t.request('POST', '/api/nodes', { title: 'B' });
    t.tick();
    await t.request('PATCH', `/api/nodes/${a.id}`, { position: { x: 1, y: 1 } });

    const list = (await t.request<GraphNode[]>('GET', '/api/nodes')).body;
    expect(list.map((n) => n.title)).toEqual(['B', 'A']);
    expect(list[1]?.position).toEqual({ x: 1, y: 1 });
  });

  it('updates edge props', async () => {
    const a = (await t.request<GraphNode>('POST', '/api/nodes', { title: 'A' })).body;
    const edge = (
      await t.request<Edge>('POST', '/api/edges', { fromId: a.id, toId: a.id, name: 'R' })
    ).body;
    const res = await t.request<Edge>('PATCH', `/api/edges/${edge.id}`, { props: { w: 3 } });
    expect(res.body.props).toEqual({ w: 3 });
  });

  it('renames and recolours a tag; sibling names are unique case-insensitively', async () => {
    const work = (await t.request<Tag>('POST', '/api/tags', { name: 'Work' })).body;
    const dup = await t.request<ApiErrorBody>('POST', '/api/tags', { name: 'work ' });
    expect(dup.status).toBe(409);

    // Same name under a different parent is fine.
    expect((await t.request('POST', '/api/tags', { name: 'Work', parentId: work.id })).status).toBe(
      201,
    );

    const renamed = await t.request<Tag>('PATCH', `/api/tags/${work.id}`, {
      name: 'Job',
      color: '#ff0000',
    });
    expect(renamed.body).toMatchObject({ name: 'Job', color: '#ff0000' });
  });
});

describe('a read-only device (the phone app)', () => {
  it('refuses every write but its own sync', async () => {
    const ro = await createTestApp({ readOnly: true });
    const id = crypto.randomUUID();
    // Every route in the source, so a new write can't be forgotten here.
    const source = readFileSync(new URL('../localApi.ts', import.meta.url), 'utf8');
    const writes = [...source.matchAll(/add\(\s*'([A-Z]+)',\s*'([^']+)'/g)]
      .map(([, method = '', path = '']) => ({ method, path }))
      .filter((r) => r.method !== 'GET');
    expect(writes.length).toBeGreaterThan(20);
    const allowed = ['POST /sync/connect', 'POST /sync/pull', 'POST /sync/export', 'DELETE /sync'];
    for (const { method, path } of writes) {
      const route = `${method} ${path}`;
      const res = await ro.request<ApiErrorBody>(
        method,
        `/api${path.replace(/:\w+/g, id)}`,
        method === 'DELETE' ? undefined : {},
      );
      if (allowed.includes(route)) expect(res.status, route).not.toBe(403);
      else expect([res.status, res.body.error.reason], route).toEqual([403, 'READ_ONLY']);
    }
    await ro.close();
  });
});
