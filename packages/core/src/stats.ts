import { z } from 'zod';
import { computeTagExp, fieldProgress, type ExpTag, type LevelConfig } from './exp.js';

/** GET /api/stats: weeks shown unless asked otherwise. */
export const STATS_WEEKS = 12;
/** A field with notes counts as neglected once nothing in it was touched for this long. */
export const NEGLECTED_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export const statsQuerySchema = z.strictObject({
  weeks: z.coerce.number().int().min(2).max(52).default(STATS_WEEKS),
});

/** A live note, with when each thing that earns EXP was added. */
export interface StatsNode {
  createdAt: number;
  /** The last edit of the note or its 5 Whys, or a link of it. */
  touchedAt: number;
  words: number;
  /** Its live tags: `since` = first tagged, `touchedAt` = last (re)tagged. */
  tags: readonly { id: string; since: number; touchedAt: number }[];
  whys: readonly { createdAt: number; depths: readonly number[] }[];
  /** One entry per other note it is linked with: since when. */
  links: readonly number[];
}

export interface LevelUp {
  tagId: string;
  from: number;
  to: number;
}

export interface StatsWeek {
  /** Monday 00:00 in this device's time zone. */
  start: number;
  /** Notes created that week that still exist. */
  notes: number;
  levelUps: LevelUp[];
}

export interface NeglectedField {
  tagId: string;
  touchedAt: number;
  /** Whole days since then. */
  days: number;
}

/** GET /api/stats */
export interface LearningStats {
  /** Oldest first; the last one is the current week. */
  weeks: StatsWeek[];
  /** Longest untouched first. */
  neglected: NeglectedField[];
}

/** Monday 00:00 (local time) of the week `ms` falls in, plus `weeks` weeks. */
export function weekStart(ms: number, weeks = 0): number {
  const d = new Date(ms);
  // By calendar day, not by 7 × 24 h: a week with a clock change isn't 168 h long.
  return new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() - ((d.getDay() + 6) % 7) + weeks * 7,
  ).getTime();
}

/**
 * New notes and level-ups per week, and the fields left alone. No history is
 * stored, so past levels are worked out from when each note, tag, 5 Whys
 * session and link was added, with today's text, tag tree and level rules:
 * text added to an old note counts from the note's first day, a link whose end
 * was moved from when it was first made, and deleted notes don't count at all.
 */
export function learningStats(
  tags: readonly ExpTag[],
  nodes: readonly StatsNode[],
  config: LevelConfig,
  now: number,
  weekCount = STATS_WEEKS,
): LearningStats {
  const levelsBefore = (time: number): Map<string, number> => {
    const known = nodes
      .filter((n) => n.createdAt < time)
      .map((n) => ({
        words: n.words,
        tagIds: n.tags.filter((t) => t.since < time).map((t) => t.id),
        whyDepths: n.whys.filter((w) => w.createdAt < time).flatMap((w) => w.depths),
        linked: n.links.filter((since) => since < time).length,
      }));
    return new Map(
      [...computeTagExp(tags, known, config)].map(([id, totals]) => [
        id,
        fieldProgress(totals, config).level,
      ]),
    );
  };

  const weeks: StatsWeek[] = [];
  let before = levelsBefore(weekStart(now, 1 - weekCount));
  for (let i = 1 - weekCount; i <= 0; i++) {
    const start = weekStart(now, i);
    // The current week takes everything else (a note from a device whose clock
    // runs ahead), so its levels are the ones shown everywhere else.
    const end = i === 0 ? Infinity : weekStart(now, i + 1);
    const after = levelsBefore(end);
    const levelUps: LevelUp[] = [];
    for (const [tagId, to] of after) {
      const from = before.get(tagId) ?? 1;
      if (to > from) levelUps.push({ tagId, from, to });
    }
    weeks.push({
      start,
      notes: nodes.filter((n) => n.createdAt >= start && n.createdAt < end).length,
      levelUps,
    });
    before = after;
  }
  return { weeks, neglected: neglectedFields(tags, nodes, now) };
}

function neglectedFields(
  tags: readonly ExpTag[],
  nodes: readonly StatsNode[],
  now: number,
): NeglectedField[] {
  const parentOf = new Map(tags.map((t) => [t.id, t.parentId]));
  const touched = new Map<string, number>();
  for (const node of nodes) {
    for (const tag of node.tags) {
      const at = Math.max(node.touchedAt, tag.touchedAt);
      const seen = new Set<string>(); // cycle guard
      for (let id: string | null = tag.id; id !== null && !seen.has(id);) {
        if (!parentOf.has(id)) break; // unknown or deleted tag
        seen.add(id);
        touched.set(id, Math.max(touched.get(id) ?? 0, at));
        id = parentOf.get(id) ?? null;
      }
    }
  }
  // A parent that was last touched through one of its children says nothing new.
  const saidByChild = new Set<string>();
  for (const [id, at] of touched) {
    const parent = parentOf.get(id) ?? null;
    if (parent !== null && touched.get(parent) === at) saidByChild.add(parent);
  }
  return [...touched]
    .filter(([id, at]) => !saidByChild.has(id) && now - at >= NEGLECTED_DAYS * DAY_MS)
    .map(([tagId, touchedAt]) => ({
      tagId,
      touchedAt,
      days: Math.floor((now - touchedAt) / DAY_MS),
    }))
    .sort((a, b) => a.touchedAt - b.touchedAt || (a.tagId < b.tagId ? -1 : 1));
}
