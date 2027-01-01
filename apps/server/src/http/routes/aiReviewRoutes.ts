import { aiReviewQuerySchema, type AiReviewList } from '@km/core';
import type { SettingsRepository } from '@km/engine';
import type { FastifyInstance } from 'fastify';
import { lastProblem } from '../../ai/reviewer.js';
import type { AiReviewRepository } from '../../repositories/aiReviewRepository.js';
import { parse } from '../validation.js';

/** The AI's reviews, for the devices to show. Reading only: the hub makes them on its own. */
export function registerAiReviewRoutes(
  app: FastifyInstance,
  {
    reviews,
    settings,
    ai,
  }: {
    reviews: AiReviewRepository;
    settings: SettingsRepository;
    ai: { hour: number } | undefined;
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
}
