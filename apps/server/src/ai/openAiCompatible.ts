import type { AiReviewProblem } from '@km/core';
import { z } from 'zod';
import { AiError, type AiPrompt, type AiProvider } from './provider.js';

/** A thinking model can take a while; longer than this and it is stuck. */
const TIMEOUT_MS = 4 * 60_000;

export interface OpenAiCompatibleOptions {
  /** Up to, and without, `/chat/completions`. */
  baseUrl: string;
  apiKey: string;
  model: string;
  fetch?: typeof globalThis.fetch;
}

const answerSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable() }),
        finish_reason: z.string().nullish(),
      }),
    )
    .min(1),
});

const problemOf = (status: number): AiReviewProblem => {
  if (status === 401 || status === 403) return 'key';
  if (status === 402) return 'balance';
  if (status === 408 || status === 429 || status >= 500) return 'busy';
  return 'settings';
};

/**
 * The chat completions API that DeepSeek, OpenAI, Gemini, OpenRouter, Ollama
 * and others share: another provider is another address, key and model name.
 * Only what all of them take is sent (no provider's own options).
 */
export function createOpenAiCompatible(options: OpenAiCompatibleOptions): AiProvider {
  const { apiKey, model } = options;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const url = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`;

  return {
    model,
    async complete(prompt: AiPrompt, signal: AbortSignal): Promise<string> {
      let status: number;
      let text: string;
      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: prompt.system },
              { role: 'user', content: prompt.user },
            ],
            stream: false,
          }),
          redirect: 'error', // the key and the note go to this address only
          signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        });
        status = res.status;
        text = await res.text();
      } catch (cause) {
        const late = cause instanceof Error && cause.name === 'TimeoutError';
        throw new AiError(
          late ? 'answer' : 'unreachable',
          late ? `${url} took too long` : `No answer from ${url}`,
          { cause },
        );
      }
      if (status < 200 || status >= 300) {
        // Their message, short; some quote the key's end in it.
        const said = text.replaceAll(apiKey, '***').slice(0, 300);
        throw new AiError(problemOf(status), `The AI answered ${String(status)}: ${said}`);
      }
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch (cause) {
        throw new AiError('settings', `${url} sent something that is not JSON`, { cause });
      }
      const answer = answerSchema.safeParse(raw);
      const choice = answer.success ? answer.data.choices[0] : undefined;
      const content = (choice?.message.content ?? '').trim();
      if (content === '') throw new AiError('answer', 'The AI sent no text');
      // Cut off at the service's own limit: show that it is.
      return choice?.finish_reason === 'length' ? `${content} […]` : content;
    },
  };
}
