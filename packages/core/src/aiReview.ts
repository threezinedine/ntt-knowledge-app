import { z } from 'zod';
import { idSchema, timestampSchema } from './schemas/common.js';

/**
 * AI reviews: once a day the hub picks up to three notes from the newest
 * pushed version, one in each way below, and has an AI review what was done
 * to them (text, links, 5 Whys). It only reviews: nothing it says changes the
 * graph. The reviews are kept on the hub, beside the versions and not in them,
 * so they never make a device's copy differ from the hub's.
 */

/** How a note was picked: worked on lately, in a field stuck at a bottleneck, or by chance. */
export const AI_REVIEW_PICKS = ['recent', 'stuck', 'random'] as const;
export type AiReviewPick = (typeof AI_REVIEW_PICKS)[number];

/** Why the last run stopped: what the owner can do something about. */
export const AI_REVIEW_PROBLEMS = [
  /** The provider refused the API key. */
  'key',
  /** No credit left. */
  'balance',
  /** Too many requests, or trouble on the provider's side. */
  'busy',
  /** The provider refused the request: a wrong model name or address. */
  'settings',
  /** No answer: no internet, or a wrong address. */
  'unreachable',
  /** It answered with nothing usable. */
  'answer',
] as const;
export type AiReviewProblem = (typeof AI_REVIEW_PROBLEMS)[number];

export const aiReviewSchema = z.object({
  id: idSchema,
  nodeId: idSchema,
  /** The note's name when it was reviewed (it may be renamed or gone since). */
  nodeTitle: z.string(),
  pick: z.enum(AI_REVIEW_PICKS),
  /** Markdown. */
  text: z.string(),
  model: z.string(),
  /** The hub version it was read from. */
  version: z.number().int().positive(),
  createdAt: timestampSchema,
});
export type AiReview = z.infer<typeof aiReviewSchema>;

/** Newest first; this many at most in one answer. */
export const AI_REVIEW_LIST_LIMIT = 60;

/** GET /api/hub/ai-reviews (on the hub): all notes' reviews, or one note's. */
export const aiReviewQuerySchema = z.strictObject({ nodeId: idSchema.optional() });
export type AiReviewQuery = z.output<typeof aiReviewQuerySchema>;

/** Its answer. Not strict: a newer hub may say more. */
export const aiReviewListSchema = z.object({
  /** The hub has an API key. */
  enabled: z.boolean(),
  /** The hour of the day the hub runs it (its own clock). */
  hour: z.number().int().min(0).max(23),
  /** Why today's reviews aren't (all) there; null when nothing went wrong. */
  problem: z.enum(AI_REVIEW_PROBLEMS).nullable().catch('answer'),
  reviews: z.array(aiReviewSchema),
});
export type AiReviewList = z.infer<typeof aiReviewListSchema>;

/** GET /api/ai-reviews (on the device): null without a hub, or with one too old to know them. */
export type DeviceAiReviews =
  (AiReviewList & { /** The hub didn't answer: as last fetched. */ stale: boolean }) | null;
