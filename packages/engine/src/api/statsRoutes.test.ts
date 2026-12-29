import { levelConfigSchema, type GraphNode, type LearningStats, type Tag } from '@km/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../testing/testApp.js';

const DAY = 24 * 60 * 60 * 1000;
let t: TestApp;
beforeEach(async () => {
  t = await createTestApp({
    levelConfig: levelConfigSchema.parse({
      expPerNode: 10,
      wordsPerExp: 1,
      maxContentExpPerNode: 0,
      expPerWhy: 5,
      maxWhysExpPerNode: 100,
      expPerLink: 5,
      maxLinksExpPerNode: 50,
      levelThresholds: [20, 40],
    }),
  });
});
afterEach(async () => {
  await t.close();
});

const tag = async (name: string) => (await t.request<Tag>('POST', '/api/tags', { name })).body;
const node = async (title: string, tagIds: string[]) =>
  (await t.request<GraphNode>('POST', '/api/nodes', { title, tagIds })).body;
const stats = async (query = '') =>
  (await t.request<LearningStats>('GET', `/api/stats${query}`)).body;

describe('GET /api/stats', () => {
  it('is all zeros for an empty graph', async () => {
    const body = await stats();
    expect(body.weeks).toHaveLength(12);
    expect(body.weeks.every((w) => w.notes === 0 && w.levelUps.length === 0)).toBe(true);
    expect(body.neglected).toEqual([]);
  });

  it('counts notes and level-ups per week from the graph; deleted notes go', async () => {
    const cpu = await tag('CPU');
    const a = await node('A', [cpu.id]);
    t.tick(7 * DAY);
    const b = await node('B', [cpu.id]);
    const gone = await node('Gone', [cpu.id]);
    await t.request('DELETE', `/api/nodes/${gone.id}`);
    let body = await stats('?weeks=3');
    expect(body.weeks.map((w) => w.notes)).toEqual([0, 1, 1]);
    expect(body.weeks[2]?.levelUps).toEqual([{ tagId: cpu.id, from: 1, to: 2 }]);

    // Two links between the same notes count once (20 + 2 × 5 = 30, still level 2).
    t.tick(7 * DAY);
    for (const name of ['HAS', 'USES'])
      await t.request('POST', '/api/edges', { fromId: a.id, toId: b.id, name });
    expect((await stats('?weeks=2')).weeks[1]?.levelUps).toEqual([]);

    const whys = [{ question: 'Why?', answer: 'So', children: [] }];
    for (let i = 0; i < 2; i++)
      expect((await t.request('POST', `/api/nodes/${a.id}/whys`, { whys })).status).toBe(201);
    body = await stats('?weeks=2');
    expect(body.weeks[1]?.levelUps).toEqual([{ tagId: cpu.id, from: 2, to: 3 }]);
  });

  it('lists a field untouched for two weeks until one of its notes is edited', async () => {
    const cpu = await tag('CPU');
    const a = await node('A', [cpu.id]);
    t.tick(13 * DAY);
    expect((await stats()).neglected).toEqual([]);
    t.tick(3 * DAY);
    expect((await stats()).neglected).toMatchObject([{ tagId: cpu.id, days: 16 }]);
    await t.request('PATCH', `/api/nodes/${a.id}`, { content: 'more' });
    expect((await stats()).neglected).toEqual([]);
  });

  it('moving the end of an old link into a field counts as touching it', async () => {
    const cpu = await tag('CPU');
    const a = await node('A', []);
    const b = await node('B', []);
    const c = await node('C', [cpu.id]);
    const { body: edge } = await t.request<{ id: string }>('POST', '/api/edges', {
      fromId: a.id,
      toId: b.id,
      name: 'HAS',
    });
    t.tick(20 * DAY);
    expect((await stats()).neglected).toHaveLength(1);
    await t.request('PATCH', `/api/edges/${edge.id}`, { toId: c.id });
    expect((await stats()).neglected).toEqual([]);
  });

  it('refuses unknown or out-of-range options', async () => {
    expect((await t.request('GET', '/api/stats?weeks=500')).status).toBe(400);
    expect((await t.request('GET', '/api/stats?days=3')).status).toBe(400);
  });
});
