import type { AiReviewProblem } from '@km/core';

export interface AiPrompt {
  system: string;
  user: string;
}

/**
 * An AI that answers one prompt with text. The reviewer knows nothing else
 * about it: to use a service that doesn't speak the OpenAI-compatible API
 * (openAiCompatible.ts), write another one of these and create it in main.ts.
 */
export interface AiProvider {
  /** Shown with each review. */
  readonly model: string;
  /** Throws an `AiError` when it has no answer. */
  complete: (prompt: AiPrompt, signal: AbortSignal) => Promise<string>;
}

export class AiError extends Error {
  constructor(
    readonly problem: AiReviewProblem,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'AiError';
  }
}
