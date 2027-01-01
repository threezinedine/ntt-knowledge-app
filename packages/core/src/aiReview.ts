import { z } from 'zod';
import { idSchema, timestampSchema } from './schemas/common.js';

/**
 * AI reviews: once a day the hub picks up to three notes from the newest
 * pushed version, one in each way below, and has an AI review what was done
 * to them (text, links, 5 Whys). It only reviews: nothing it says changes the
 * graph. The reviews are kept on the hub, beside the versions and not in them,
 * so they never make a device's copy differ from the hub's. A note's page can
 * also ask for a review of that note at once (POST /api/hub/ai-reviews).
 */

/** The daily ones: worked on lately, in a field stuck at a bottleneck, or by chance. */
export const AI_REVIEW_DAILY_PICKS = ['recent', 'stuck', 'random'] as const;
export type AiReviewDailyPick = (typeof AI_REVIEW_DAILY_PICKS)[number];
/** How a note was picked: in one of the daily ways, or asked for on its page. */
export const AI_REVIEW_PICKS = [...AI_REVIEW_DAILY_PICKS, 'asked'] as const;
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
  /** A newer hub may have more ways: shown as a random one. */
  pick: z.enum(AI_REVIEW_PICKS).catch('random'),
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

/** How many a day can be asked for, failed ones included: what that can cost. */
export const AI_REVIEW_MAX_ASKED = 20;

/** POST /api/hub/ai-reviews: review this note now, as it is in the newest pushed version. */
export const aiReviewAskSchema = z.strictObject({ nodeId: idSchema });

/** Why there is no review of a note that was asked for. */
export const AI_REVIEW_ASK_PROBLEMS = [
  ...AI_REVIEW_PROBLEMS,
  /** The hub has no API key. */
  'off',
  /** The note isn't in the newest pushed version. */
  'notPushed',
  /** Neither text nor 5 Whys there. */
  'empty',
  /** As many as a day allows have been asked for. */
  'limit',
] as const;
export type AiReviewAskProblem = (typeof AI_REVIEW_ASK_PROBLEMS)[number];

/** Its answer, once the AI is done (minutes at worst): the review, or why there is none. */
export const aiReviewAnswerSchema = z.object({
  review: aiReviewSchema.nullable(),
  problem: z.enum(AI_REVIEW_ASK_PROBLEMS).nullable().catch('answer'),
});
export type AiReviewAnswer = z.infer<typeof aiReviewAnswerSchema>;

/** GET /api/ai-reviews (on the device): null without a hub, or with one too old to know them. */
export type DeviceAiReviews =
  (AiReviewList & { /** The hub didn't answer: as last fetched. */ stale: boolean }) | null;
