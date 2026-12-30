import type { TagExp } from '@km/core';
import { describe, expect, it } from 'vitest';
import { detectLevelUps } from './levelUps';

const e = (tagId: string, level: number): TagExp => ({
  tagId,
  level,
  exp: 0,
  nodeCount: 0,
  levelStartExp: 0,
  nextLevelExp: 50,
  bottleneck: null,
});

describe('detectLevelUps', () => {
  it('records the first snapshot without celebrating', () => {
    const { ups, best } = detectLevelUps(new Map(), [e('a', 3), e('b', 1)]);
    expect(ups).toEqual([]);
    expect([...best]).toEqual([
      ['a', 3],
      ['b', 1],
    ]);
  });

  it('reports every tag that passes its best level, at its new level', () => {
    const start = new Map([
      ['a', 1],
      ['b', 2],
      ['c', 1],
    ]);
    const { ups, best } = detectLevelUps(start, [e('a', 2), e('b', 2), e('c', 3)]);
    expect(ups).toEqual([
      { tagId: 'a', level: 2, breakthrough: false },
      { tagId: 'c', level: 3, breakthrough: false },
    ]);
    expect(best.get('c')).toBe(3);
  });

  it('does not celebrate a new tag, or a level regained after dropping', () => {
    const start = new Map([['a', 2]]);
    const down = detectLevelUps(start, [e('a', 1), e('new', 2)]);
    expect(down.ups).toEqual([]);
    expect(down.best.get('a')).toBe(2);
    expect(detectLevelUps(down.best, [e('a', 2), e('new', 2)]).ups).toEqual([]);
    expect(detectLevelUps(down.best, [e('a', 3)]).ups).toEqual([
      { tagId: 'a', level: 3, breakthrough: false },
    ]);
  });

  it('tells a breakthrough from any other level up', () => {
    const held = { words: 0, wordNotes: 0, chains: 1, chainNotes: 1, saved: 700 };
    const first = detectLevelUps(new Map(), [{ ...e('a', 3), bottleneck: held }, e('b', 3)]);
    expect([...first.stuck]).toEqual(['a']);
    const { ups, stuck } = detectLevelUps(first.best, [e('a', 6), e('b', 4)], first.stuck);
    expect(ups).toEqual([
      { tagId: 'a', level: 6, breakthrough: true },
      { tagId: 'b', level: 4, breakthrough: false },
    ]);
    expect(stuck.size).toBe(0);
  });
});
