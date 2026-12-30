import { describe, expect, it } from 'vitest';
import { levelConfigSchema } from './exp.js';
import { learningStats, weekStart, type StatsNode } from './stats.js';

const config = levelConfigSchema.parse({
  expPerNode: 10,
  wordsPerExp: 1,
  maxContentExpPerNode: 0,
  expPerWhy: 5,
  maxWhysExpPerNode: 100,
  expPerLink: 5,
  maxLinksExpPerNode: 50,
  levelThresholds: [20, 40],
});
// A Wednesday, local time.
const now = new Date(2026, 6, 15, 12).getTime();
const daysAgo = (n: number) => new Date(2026, 6, 15 - n, 12).getTime();
const note = (day: number, tagIds: string[], more: Partial<StatsNode> = {}): StatsNode => ({
  createdAt: daysAgo(day),
  touchedAt: daysAgo(day),
  words: 0,
  tags: tagIds.map((id) => ({ id, since: daysAgo(day), touchedAt: daysAgo(day) })),
  whys: [],
  links: [],
  ...more,
});
const tags = [
  { id: 'cs', parentId: null },
  { id: 'cpu', parentId: 'cs' },
  { id: 'eco', parentId: null },
];

describe('weekStart', () => {
  it('is Monday midnight, Sunday belonging to the week before', () => {
    const monday = new Date(2026, 6, 13).getTime();
    expect(weekStart(now)).toBe(monday);
    expect(weekStart(monday)).toBe(monday);
    expect(weekStart(monday - 1)).toBe(new Date(2026, 6, 6).getTime());
    expect(weekStart(now, -2)).toBe(new Date(2026, 5, 29).getTime());
  });
});

describe('learningStats', () => {
  it('counts new notes per week, tagged or not, older ones left out', () => {
    const { weeks } = learningStats(
      tags,
      [note(0, []), note(1, ['cpu']), note(7, ['cpu']), note(60, ['cpu'])],
      config,
      now,
      3,
    );
    expect(weeks.map((w) => w.notes)).toEqual([0, 1, 2]);
    expect(weeks[2]?.start).toBe(weekStart(now));
  });

  it('puts the jump past a bottleneck in the week it was dug through', () => {
    const table = levelConfigSchema.parse({
      expPerNode: 10,
      expPerWhy: 5,
      expPerLink: 0,
      levelThresholds: [10, 20, 30],
      bottlenecks: [{ level: 1, content: 0, whys: 5 }],
    });
    const tags = [{ id: 'cs', parentId: null }];
    const node = (more: Partial<StatsNode>): StatsNode => ({
      createdAt: daysAgo(30),
      touchedAt: daysAgo(1),
      words: 0,
      tags: [{ id: 'cs', since: daysAgo(30), touchedAt: daysAgo(30) }],
      whys: [],
      links: [],
      ...more,
    });
    const nodes = [node({}), node({}), node({ whys: [{ createdAt: daysAgo(8), depths: [1] }] })];
    const { weeks } = learningStats(tags, nodes, table, now, 3);
    expect(weeks.map((w) => w.levelUps)).toEqual([[], [{ tagId: 'cs', from: 1, to: 4 }], []]);
  });

  it('puts a level-up in the week it was earned, for the field and its parents', () => {
    const { weeks } = learningStats(
      tags,
      [note(60, ['cpu']), note(8, ['cpu']), note(1, ['cpu']), note(1, ['cs'])],
      config,
      now,
      3,
    );
    expect(weeks[0]?.levelUps).toEqual([]);
    expect(weeks[1]?.levelUps).toEqual([
      { tagId: 'cs', from: 1, to: 2 },
      { tagId: 'cpu', from: 1, to: 2 },
    ]);
    expect(weeks[2]?.levelUps).toEqual([{ tagId: 'cs', from: 2, to: 3 }]);
  });

  it('counts whys, links and tags from when they were added', () => {
    const levelUpWeek = (more: Partial<StatsNode>) =>
      learningStats(tags, [note(60, ['eco'], more)], config, now, 3).weeks.findIndex(
        (w) => w.levelUps.length > 0,
      );
    expect(levelUpWeek({ whys: [{ createdAt: daysAgo(8), depths: [1, 2] }] })).toBe(1);
    expect(levelUpWeek({ links: [daysAgo(60), daysAgo(1)] })).toBe(2);
    expect(
      levelUpWeek({
        links: [daysAgo(60), daysAgo(60)],
        tags: [{ id: 'eco', since: daysAgo(8), touchedAt: daysAgo(8) }],
      }),
    ).toBe(1);
  });

  it('a note dated in the future counts for this week', () => {
    const { weeks } = learningStats(tags, [note(-30, ['eco'])], config, now, 3);
    expect(weeks.map((w) => w.notes)).toEqual([0, 0, 1]);
  });

  it('lists fields untouched for two weeks, longest first; empty fields never', () => {
    const { neglected } = learningStats(
      [...tags, { id: 'empty', parentId: null }],
      [note(40, ['cpu']), note(20, ['cs']), note(50, ['eco'])],
      config,
      now,
    );
    expect(neglected.map((f) => [f.tagId, f.days])).toEqual([
      ['eco', 50],
      ['cpu', 40],
      ['cs', 20],
    ]);
  });

  it('names the child only, when its parent was last touched through it', () => {
    const only = learningStats(tags, [note(40, ['cpu'])], config, now).neglected;
    expect(only.map((f) => f.tagId)).toEqual(['cpu']);
  });

  it('an edit, or tagging an old note, brings a field back', () => {
    const edited = note(40, ['eco'], { touchedAt: daysAgo(3) });
    const tagged = note(40, [], {
      tags: [{ id: 'eco', since: daysAgo(3), touchedAt: daysAgo(3) }],
    });
    expect(learningStats(tags, [edited], config, now).neglected).toEqual([]);
    expect(learningStats(tags, [tagged], config, now).neglected).toEqual([]);
  });

  it('survives a cycle in the tag tree', () => {
    const loop = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ];
    expect(() => learningStats(loop, [note(40, ['a'])], config, now)).not.toThrow();
  });
});
