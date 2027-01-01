import type { AiReviewDailyPick } from '@km/core';
import type { NoteMaterial } from './material.js';

const DAY_MS = 24 * 60 * 60_000;
/** A note that hasn't changed since its last review waits this long for another. */
const UNCHANGED_WAIT_MS = 30 * DAY_MS;

/** A note's newest review. */
export interface LastReview {
  createdAt: number;
  fingerprint: string;
}

type Candidate = Pick<NoteMaterial, 'stuck' | 'touchedAt' | 'fingerprint' | 'sessions'> & {
  node: { id: string };
};

/**
 * The note to review for one of the day's picks, or null when none is left
 * worth it. `taken`: the notes reviewed today already.
 *
 * Never again what the AI has seen as it is, until 30 days have passed.
 */
export function pickNote<T extends Candidate>(
  pick: AiReviewDailyPick,
  notes: readonly T[],
  last: ReadonlyMap<string, LastReview>,
  taken: ReadonlySet<string>,
  now: number,
  random: () => number = Math.random,
): T | null {
  const open = notes.filter((n) => {
    if (taken.has(n.node.id)) return false;
    const seen = last.get(n.node.id);
    return seen?.fingerprint !== n.fingerprint || now - seen.createdAt >= UNCHANGED_WAIT_MS;
  });
  const first = (compare: (a: T, b: T) => number): T | null => [...open].sort(compare)[0] ?? null;
  const reviewedAt = (n: T) => last.get(n.node.id)?.createdAt ?? 0;
  const unchanged = (n: T) => (last.get(n.node.id)?.fingerprint === n.fingerprint ? 1 : 0);

  switch (pick) {
    case 'recent':
      return first((a, b) => unchanged(a) - unchanged(b) || b.touchedAt - a.touchedAt);
    case 'stuck': {
      // The one that waited longest; of those never reviewed, the least dug into.
      const found = open
        .filter((n) => n.stuck)
        .sort((a, b) => reviewedAt(a) - reviewedAt(b) || a.sessions.length - b.sessions.length);
      return found[0] ?? null;
    }
    case 'random':
      return open[Math.min(open.length - 1, Math.floor(random() * open.length))] ?? null;
  }
}
