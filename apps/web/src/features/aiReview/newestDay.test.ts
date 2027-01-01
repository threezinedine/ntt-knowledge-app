import type { AiReview } from '@km/core';
import { describe, expect, it } from 'vitest';
import { newestDay } from './newestDay';

const review = (id: string, at: Date): AiReview => ({
  id,
  nodeId: 'n',
  nodeTitle: 'N',
  pick: 'recent',
  text: 'ok',
  model: 'm',
  version: 1,
  createdAt: at.getTime(),
});

describe('newestDay', () => {
  it("splits off the newest review's day", () => {
    const reviews = [
      review('c', new Date(2026, 5, 3, 6, 2)),
      review('b', new Date(2026, 5, 3, 6, 1)),
      review('a', new Date(2026, 5, 2, 23, 59)),
    ];
    const { newest, older } = newestDay(reviews);
    expect(newest.map((r) => r.id)).toEqual(['c', 'b']);
    expect(older.map((r) => r.id)).toEqual(['a']);
    expect(newestDay([])).toEqual({ newest: [], older: [] });
  });
});
