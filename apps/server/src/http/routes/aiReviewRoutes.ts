import {
  aiReviewAskSchema,
  aiReviewQuerySchema,
  type AiReviewAnswer,
  type AiReviewList,
} from '@km/core';
import type { SettingsRepository } from '@km/engine';
import type { FastifyInstance } from 'fastify';
import { lastProblem } from '../../ai/reviewer.js';
import type { AiReviewRepository } from '../../repositories/aiReviewRepository.js';
import { parse } from '../validation.js';

export interface AiOptions {
  /** The daily reviews run from this hour of the day. */
  hour: number;
  /** Has one note reviewed now (ai/reviewer.ts). */
  ask: (nodeId: string) => Promise<AiReviewAnswer>;
}

/** The AI's reviews, for the devices to show, and asking for one (the write rule is hubRoutes.ts'). */
export function registerAiReviewRoutes(
  app: FastifyInstance,
  {
    reviews,
    settings,
    ai,
  }: {
    reviews: AiReviewRepository;
    settings: SettingsRepository;
    ai: AiOptions | undefined;
  },
): void {
  app.get('/api/hub/ai-reviews', (request): AiReviewList => {
    const { nodeId } = parse(aiReviewQuerySchema, request.query);
    return {
      enabled: ai !== undefined,
      hour: ai?.hour ?? 0,
      problem: ai === undefined ? null : lastProblem(settings),
      reviews: reviews.list(nodeId),
    };
  });

  app.post('/api/hub/ai-reviews', (request): Promise<AiReviewAnswer> | AiReviewAnswer => {
    const { nodeId } = parse(aiReviewAskSchema, request.body);
    return ai ? ai.ask(nodeId) : { review: null, problem: 'off' };
  });
}
