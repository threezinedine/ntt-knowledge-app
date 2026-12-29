import type { CreateNodeData } from '@km/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../database.js';
import { memoryDb } from '../testing/memoryDb.js';
import { createRepositories, type Repositories } from './index.js';
import { snapshotFingerprint } from './snapshotRepository.js';

/**
 * The fingerprint stands in for the snapshot's hash in the status poll, so
 * every write must move it, even with a clock that doesn't (fixed here).
 */
let db: Database;
let repos: Repositories;

beforeEach(() => {
  db = memoryDb();
  repos = createRepositories({ db, now: () => 1_000, newId: () => crypto.randomUUID() });
});
afterEach(() => {
  db.close();
});

const nodeData = (title: string): CreateNodeData => ({
  title,
  content: '',
  shortTitle: null,
  showShort: false,
  props: {},
  position: null,
  tagIds: [],
});

describe('snapshotFingerprint (fixed clock)', () => {
  it('moves on deletes in the same millisecond as the write before', () => {
    const a = repos.nodes.create(nodeData('A'));
    const b = repos.nodes.create(nodeData('B'));
    const edge = repos.edges.create({ fromId: a.id, toId: b.id, name: 'R', props: {} });
    const tag = repos.tags.create({ name: 'T', parentId: null, color: null });
    const seen = new Set([snapshotFingerprint(db)]);
    const step = (write: () => void) => {
      write();
      const now = snapshotFingerprint(db);
      expect(seen.has(now)).toBe(false);
      seen.add(now);
    };
    step(() => {
      repos.edges.remove(edge.id);
    });
    step(() => {
      repos.tags.remove(tag.id);
    });
    step(() => {
      repos.nodes.update(a.id, { position: { x: 1, y: 2 } });
    });
    step(() => {
      repos.nodes.update(a.id, { position: { x: 3, y: 4 } });
    });
    step(() => {
      repos.nodes.remove(a.id);
    });
  });

  it('counts tombstones, so a delete that keeps every timestamp still shows', () => {
    const a = repos.nodes.create(nodeData('A'));
    const before = snapshotFingerprint(db);
    db.prepare('UPDATE nodes SET deleted_at = updated_at WHERE id = ?').run(a.id);
    expect(snapshotFingerprint(db)).not.toBe(before);
  });
});

describe('snapshotFingerprint on a big table', () => {
  it('moves on every 1 ms step (a float sum would drop some)', () => {
    let clock = 1_700_000_000_001;
    repos = createRepositories({ db, now: () => clock++, newId: () => crypto.randomUUID() });
    let id = '';
    for (let i = 0; i < 6_000; i++) id = repos.nodes.create(nodeData(`N${String(i)}`)).id;
    const bump = db.prepare('UPDATE nodes SET updated_at = updated_at + 1 WHERE id = ?');
    const seen = new Set([snapshotFingerprint(db)]);
    for (let i = 0; i < 20; i++) {
      bump.run(id);
      seen.add(snapshotFingerprint(db));
    }
    expect(seen.size).toBe(21);
  });
});
