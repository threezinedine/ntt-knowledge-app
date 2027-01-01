import type { AiReview } from '@km/core';

/** Reviews (newest first) split into the newest one's day, by this device's clock, and the rest. */
export function newestDay(reviews: readonly AiReview[]): { newest: AiReview[]; older: AiReview[] } {
  const day = (r: AiReview) => new Date(r.createdAt).toDateString();
  const first = reviews[0];
  if (!first) return { newest: [], older: [] };
  return {
    newest: reviews.filter((r) => day(r) === day(first)),
    older: reviews.filter((r) => day(r) !== day(first)),
  };
}
