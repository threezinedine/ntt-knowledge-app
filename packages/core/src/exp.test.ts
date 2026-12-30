import { describe, expect, it } from 'vitest';
import {
  bottlenecks,
  computeTagExp,
  countWords,
  DEFAULT_LEVEL_CONFIG,
  expSnapshot,
  fieldProgress,
  levelConfigSchema,
  linksExp,
  receivedLevelConfigSchema,
  levelFor,
  nodeExp,
  whysExp,
} from './exp.js';

const config = levelConfigSchema.parse({
  expPerNode: 10,
  wordsPerExp: 10,
  maxContentExpPerNode: 5,
  levelThresholds: [20, 50, 100],
});

describe('countWords', () => {
  it('counts words in markdown, Vietnamese syllables one each', () => {
    expect(countWords('# Đồ thị\n\n- node **và** cạnh, x-ray')).toBe(6); // x-ray is one
    expect(countWords('')).toBe(0);
    expect(countWords("don't 2026")).toBe(2);
  });
});

describe('nodeExp', () => {
  it('is the base plus a capped bonus for content', () => {
    expect(nodeExp(0, config)).toBe(10);
    expect(nodeExp(25, config)).toBe(12);
    expect(nodeExp(1000, config)).toBe(15); // capped
  });
});

describe('whysExp', () => {
  const whys = levelConfigSchema.parse({ expPerWhy: 5, maxWhysExpPerNode: 100 });

  it('doubles per level of depth', () => {
    expect(whysExp([], whys)).toBe(0);
    expect(whysExp([1], whys)).toBe(5);
    expect(whysExp([2], whys)).toBe(10);
    expect(whysExp([1, 2, 3, 4], whys)).toBe(5 + 10 + 20 + 40);
  });

  it('is capped per node, even for a very deep why', () => {
    expect(whysExp([1, 2, 3, 4, 5], whys)).toBe(100); // 155 uncapped
    expect(whysExp([30], whys)).toBe(100);
  });

  it('defaults to 5 per top-level why, at most 200 per node', () => {
    expect(whysExp([1, 3], DEFAULT_LEVEL_CONFIG)).toBe(25);
    expect(whysExp([6, 6], DEFAULT_LEVEL_CONFIG)).toBe(200);
  });
});

describe('levelFor', () => {
  it('starts at level 1 and climbs at each threshold', () => {
    expect(levelFor(0, config)).toEqual({ level: 1, levelStartExp: 0, nextLevelExp: 20 });
    expect(levelFor(19, config).level).toBe(1);
    expect(levelFor(20, config)).toEqual({ level: 2, levelStartExp: 20, nextLevelExp: 50 });
    expect(levelFor(99, config).level).toBe(3);
  });

  it('stops at the top level', () => {
    expect(levelFor(100, config)).toEqual({ level: 4, levelStartExp: 100, nextLevelExp: null });
    expect(levelFor(10_000, config).level).toBe(4);
  });
});

describe('computeTagExp', () => {
  const tags = [
    { id: 'computer', parentId: null },
    { id: 'cpu', parentId: 'computer' },
    { id: 'gpu', parentId: 'computer' },
    { id: 'cooking', parentId: null },
  ];

  it('adds a node to its tags and every ancestor', () => {
    const totals = computeTagExp(
      tags,
      [{ words: 0, tagIds: ['cpu'], whyDepths: [], linked: 0 }],
      config,
    );
    expect(totals.get('cpu')).toMatchObject({ exp: 10, nodeCount: 1 });
    expect(totals.get('computer')).toMatchObject({ exp: 10, nodeCount: 1 });
    expect(totals.get('gpu')).toMatchObject({ exp: 0, nodeCount: 0 });
  });

  it('counts a node once per field, however many of its tags lie below it', () => {
    const totals = computeTagExp(
      tags,
      [{ words: 0, tagIds: ['cpu', 'gpu', 'computer'], whyDepths: [], linked: 0 }],
      config,
    );
    expect(totals.get('computer')).toMatchObject({ exp: 10, nodeCount: 1 });
  });

  it('adds 5 Whys EXP to the node, so to all its fields', () => {
    const totals = computeTagExp(
      tags,
      [{ words: 0, tagIds: ['cpu'], whyDepths: [1, 2], linked: 0 }],
      {
        ...config,
        expPerWhy: 3,
        maxWhysExpPerNode: 100,
      },
    );
    expect(totals.get('cpu')).toEqual({
      exp: 10 + 3 + 6,
      content: [],
      whys: [3 + 6],
      nodeCount: 1,
    });
    expect(totals.get('computer')).toMatchObject({ exp: 19, nodeCount: 1 });
  });

  it('ignores unknown tags and survives a corrupt cycle', () => {
    const cyclic = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ];
    const totals = computeTagExp(
      cyclic,
      [{ words: 0, tagIds: ['a', 'gone'], whyDepths: [], linked: 0 }],
      config,
    );
    expect(totals.get('a')?.exp).toBe(10);
    expect(totals.get('b')?.exp).toBe(10);
  });
});

describe('levelConfigSchema', () => {
  it('fills defaults', () => {
    expect(DEFAULT_LEVEL_CONFIG.levelThresholds.slice(0, 3)).toEqual([50, 150, 300]);
  });

  it('rejects thresholds that do not increase, and unknown keys', () => {
    expect(levelConfigSchema.safeParse({ levelThresholds: [50, 50] }).success).toBe(false);
    expect(levelConfigSchema.safeParse({ expPerTask: 3 }).success).toBe(false);
  });
});

describe('expSnapshot', () => {
  it('gives every tag its exp and level', () => {
    const snapshot = expSnapshot(
      [{ id: 'cpu', parentId: null }],
      [
        { words: 0, tagIds: ['cpu'], whyDepths: [], linked: 0 },
        { words: 0, tagIds: ['cpu'], whyDepths: [], linked: 0 },
      ],
      config,
    );
    expect(snapshot).toEqual({
      maxLevel: 4,
      tags: [
        {
          tagId: 'cpu',
          exp: 20,
          nodeCount: 2,
          level: 2,
          levelStartExp: 20,
          nextLevelExp: 50,
          bottleneck: null,
        },
      ],
    });
  });
});

describe('bottlenecks', () => {
  it('come every third level and ask for more depth each time, half of it all in the end', () => {
    expect(bottlenecks(DEFAULT_LEVEL_CONFIG).slice(0, 5)).toEqual([
      { level: 3, content: 5, whys: 25, notes: 3 }, // 10% of 300
      { level: 6, content: 32, whys: 178, notes: 6 }, // 20% of 1050
      { level: 9, content: 101, whys: 574, notes: 9 }, // 30% of 2250
      { level: 12, content: 234, whys: 1326, notes: 12 }, // 40% of 3900
      { level: 15, content: 450, whys: 2550, notes: 15 }, // 50% of 6000
    ]);
    const l18 = bottlenecks(DEFAULT_LEVEL_CONFIG)[5];
    expect((l18?.content ?? 0) + (l18?.whys ?? 0)).toBe(4275); // still 50%
  });

  it('can be set, or turned off, in the level table', () => {
    const own = [{ level: 2, content: 1, whys: 0, notes: 2 }];
    expect(bottlenecks(levelConfigSchema.parse({ bottlenecks: own }))).toEqual(own);
    expect(bottlenecks(levelConfigSchema.parse({ bottlenecks: [] }))).toEqual([]);
    const wrong = { bottlenecks: [own[0], own[0]] };
    expect(levelConfigSchema.safeParse(wrong).success).toBe(false);
  });

  it('never ask for what the table gives no EXP for', () => {
    const first = (table: object) => bottlenecks(levelConfigSchema.parse(table))[0];
    const noWhys = { level: 3, content: 30, whys: 0, notes: 3 };
    expect(first({ expPerWhy: 0 })).toEqual(noWhys);
    expect(first({ maxWhysExpPerNode: 0 })).toEqual(noWhys);
    expect(first({ maxContentExpPerNode: 0 })).toEqual({
      level: 3,
      content: 0,
      whys: 30,
      notes: 3,
    });
    expect(first({ maxContentExpPerNode: 0, expPerWhy: 0 })).toBeUndefined();
  });
});

describe('fieldProgress', () => {
  const at = (exp: number, content: number[], whys: number[]) =>
    fieldProgress({ exp, content, whys, nodeCount: 57 }, DEFAULT_LEVEL_CONFIG);
  const times = (count: number, exp: number) => Array.from({ length: count }, () => exp);

  it('climbs as usual up to a bottleneck', () => {
    expect(at(299, [], [])).toEqual({
      exp: 299,
      level: 3,
      levelStartExp: 150,
      nextLevelExp: 300,
      bottleneck: null,
    });
  });

  it('stands still there, however many notes are listed, says what is missing and keeps the rest', () => {
    expect(at(1097, [2], [])).toEqual({
      exp: 300,
      level: 3,
      levelStartExp: 150,
      nextLevelExp: 300,
      // 3 EXP of text is 60 words, 2 EXP a note; 25 of 5 Whys is 9 a note.
      bottleneck: { words: 60, wordNotes: 2, chains: 3, chainNotes: 3, saved: 797 },
    });
  });

  it('needs both text and 5 Whys', () => {
    expect(at(1097, times(3, 50), [9, 9]).bottleneck).toMatchObject({ words: 0, chains: 1 });
    expect(at(1097, [2, 2], times(3, 200)).bottleneck).toMatchObject({ words: 20, chains: 0 });
  });

  it('jumps several levels once through, up to the next one', () => {
    expect(at(1097, [2, 2, 1], [9, 9, 9])).toMatchObject({
      level: 6,
      exp: 1050,
      bottleneck: { saved: 47 },
    });
    expect(at(1097, times(6, 6), times(6, 35))).toMatchObject({
      level: 7,
      exp: 1097,
      bottleneck: null,
    });
  });

  it('asks for more notes where one cannot earn its share', () => {
    const table = levelConfigSchema.parse({
      levelThresholds: [20],
      bottlenecks: [{ level: 1, content: 0, whys: 450 }],
    });
    const totals = { exp: 500, content: [], whys: [], nodeCount: 50 };
    expect(fieldProgress(totals, table).bottleneck).toMatchObject({ chainNotes: 3 }); // 200 at most each
    const l27 = bottlenecks(DEFAULT_LEVEL_CONFIG).find((b) => b.level === 27);
    const exp = DEFAULT_LEVEL_CONFIG.levelThresholds[26] ?? 0;
    const notes = Math.ceil((l27?.whys ?? 0) / 200);
    expect(notes).toBeGreaterThan(27);
    const stuck = at(exp, times(27, 50), times(notes - 1, 200));
    expect(stuck).toMatchObject({ level: 27, bottleneck: { chainNotes: 1 } });
  });

  it('takes as many deep notes as the number of the level, however deep they are', () => {
    // Later ones take more: a note's 5 Whys can't earn that much.
    for (const gate of bottlenecks(DEFAULT_LEVEL_CONFIG).slice(0, 5)) {
      const exp = DEFAULT_LEVEL_CONFIG.levelThresholds[gate.level - 1] ?? 0;
      const deep = (notes: number) => at(exp, times(notes, 50), times(notes, 200)).level;
      expect(deep(gate.level - 1)).toBeLessThanOrEqual(gate.level);
      expect(deep(gate.level)).toBe(gate.level + 1);
    }
  });

  it('empty notes added later never cost a level', () => {
    const tags = [{ id: 'cs', parentId: null }];
    const note = (words: number, whyDepths: number[]) => ({
      words,
      tagIds: ['cs'],
      whyDepths,
      linked: 2,
    });
    const deep = Array.from({ length: 6 }, () => note(120, [1, 2, 3]));
    const levelWith = (empty: number) =>
      expSnapshot(
        tags,
        [...deep, ...Array.from({ length: empty }, () => note(0, []))],
        DEFAULT_LEVEL_CONFIG,
      ).tags[0]?.level;
    const levels = [0, 10, 40, 80, 300].map((n) => levelWith(n) ?? 0);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(levels.at(-1)).toBe(9); // the next bottleneck, however many are listed
  });

  it('has nothing to be stuck at on the top level', () => {
    const three = levelConfigSchema.parse({ levelThresholds: [20, 50] });
    const totals = { exp: 999, content: [], whys: [], nodeCount: 9 };
    expect(fieldProgress(totals, three)).toMatchObject({
      level: 3,
      nextLevelExp: null,
      bottleneck: null,
    });
  });
});

describe('linksExp', () => {
  it('counts each linked note, up to the cap', () => {
    const c = levelConfigSchema.parse({ expPerLink: 5, maxLinksExpPerNode: 12 });
    expect([0, 1, 2, 3].map((n) => linksExp(n, c))).toEqual([0, 5, 10, 12]);
  });
});

describe('receivedLevelConfigSchema', () => {
  it('also reads bottlenecks with a key it does not know', () => {
    const gate = { level: 3, content: 1, whys: 2, notes: 2 };
    const sent = { expPerNode: 99, bottlenecks: [{ ...gate, links: 4 }] };
    expect(receivedLevelConfigSchema.parse(sent)).toMatchObject({
      expPerNode: 99,
      bottlenecks: [gate],
    });
    expect(receivedLevelConfigSchema.safeParse({ bottlenecks: [gate, gate] }).success).toBe(false);
  });

  it("keeps the hub's numbers when a newer hub sends a key it doesn't know", () => {
    const sent = { expPerNode: 99, fromTheFuture: 1 };
    expect(receivedLevelConfigSchema.parse(sent)).toEqual(
      levelConfigSchema.parse({ expPerNode: 99 }),
    );
    expect(levelConfigSchema.safeParse(sent).success).toBe(false); // the hub's file: a typo
  });
});
