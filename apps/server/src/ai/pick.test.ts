import { describe, expect, it } from 'vitest';
import { pickNote } from './pick.js';

const DAY = 24 * 60 * 60_000;
const NOW = 100 * DAY;
const note = (id: string, touchedAt: number, stuck = false) => ({
  node: { id },
  touchedAt,
  stuck,
  fingerprint: `${id}-now`,
  sessions: [],
});
const seen = (id: string, daysAgo: number, same = true) =>
  [id, { createdAt: NOW - daysAgo * DAY, fingerprint: same ? `${id}-now` : 'older' }] as const;
const pick = (
  kind: Parameters<typeof pickNote>[0],
  notes: ReturnType<typeof note>[],
  last: readonly (readonly [string, { createdAt: number; fingerprint: string }])[] = [],
  taken: string[] = [],
  random = () => 0,
) => pickNote(kind, notes, new Map(last), new Set(taken), NOW, random)?.node.id ?? null;

describe('pickNote', () => {
  it('recent: the one worked on last that the AI has not seen as it is', () => {
    const notes = [note('old', 1), note('new', 3), note('mid', 2)];
    expect(pick('recent', notes)).toBe('new');
    expect(pick('recent', notes, [seen('new', 1)])).toBe('mid');
    expect(pick('recent', notes, [seen('new', 1, false)])).toBe('new'); // changed since
    expect(pick('recent', notes, [], ['new'])).toBe('mid');
  });

  it('an unchanged note comes back after 30 days, behind the changed ones', () => {
    const notes = [note('a', 9), note('b', 1)];
    expect(pick('recent', notes, [seen('a', 31)])).toBe('b');
    expect(pick('recent', notes, [seen('a', 31), seen('b', 2)])).toBe('a');
    expect(pick('recent', notes, [seen('a', 29), seen('b', 2)])).toBeNull();
  });

  it('stuck: only notes in a stuck field, the longest waiting first', () => {
    const notes = [note('free', 9), note('s1', 1, true), note('s2', 2, true)];
    expect(pick('stuck', notes, [seen('s1', 3, false)])).toBe('s2');
    expect(pick('stuck', notes, [seen('s1', 3, false), seen('s2', 2, false)])).toBe('s1');
    expect(pick('stuck', [note('free', 9)])).toBeNull();
  });

  it('random: any of them', () => {
    const notes = [note('a', 1), note('b', 2), note('c', 3)];
    expect(pick('random', notes, [], [], () => 0.5)).toBe('b');
    expect(pick('random', notes, [], [], () => 1)).toBe('c');
    expect(pick('random', [])).toBeNull();
  });
});
