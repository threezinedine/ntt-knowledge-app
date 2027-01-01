import { describe, expect, it } from 'vitest';
import { createOpenAiCompatible } from './openAiCompatible.js';
import { AiError } from './provider.js';

const signal = new AbortController().signal;
const prompt = { system: 'Review.', user: 'My note' };

function provider(answer: () => Response | Promise<Response>) {
  const sent: { url: string; init: RequestInit }[] = [];
  const ai = createOpenAiCompatible({
    baseUrl: 'https://ai.test/v1/',
    apiKey: 'sk-secret',
    model: 'some-model',
    fetch: (url, init) => {
      sent.push({ url: url as string, init: init ?? {} });
      return Promise.resolve(answer());
    },
  });
  return { ai, sent };
}
const problem = async (answer: () => Response | Promise<Response>) => {
  const error: unknown = await provider(answer)
    .ai.complete(prompt, signal)
    .then(
      () => null,
      (e: unknown) => e,
    );
  if (!(error instanceof AiError)) throw new Error('expected an AiError');
  expect(error.message).not.toContain('sk-secret');
  return error.problem;
};

describe('createOpenAiCompatible', () => {
  it('asks the chat completions API and gives back the text', async () => {
    const { ai, sent } = provider(() =>
      Response.json({
        choices: [{ message: { content: ' Good note. ', reasoning_content: 'hm' } }],
      }),
    );
    expect(await ai.complete(prompt, signal)).toBe('Good note.');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://ai.test/v1/chat/completions');
    expect(sent[0]?.init.headers).toMatchObject({ authorization: 'Bearer sk-secret' });
    expect(sent[0]?.init.redirect).toBe('error');
    expect(JSON.parse(sent[0]?.init.body as string)).toEqual({
      model: 'some-model',
      messages: [
        { role: 'system', content: 'Review.' },
        { role: 'user', content: 'My note' },
      ],
      stream: false,
    });
  });

  it('says what went wrong, and never the key', async () => {
    const status = (code: number) => () =>
      new Response('{"error":{"message":"bad key sk-secret"}}', { status: code });
    expect(await problem(status(401))).toBe('key');
    expect(await problem(status(402))).toBe('balance');
    expect(await problem(status(429))).toBe('busy');
    expect(await problem(status(503))).toBe('busy');
    expect(await problem(status(400))).toBe('settings');
    expect(await problem(status(404))).toBe('settings');
    expect(await problem(() => new Response('<html>'))).toBe('settings');
    expect(await problem(() => Response.json({ choices: [] }))).toBe('answer');
    expect(await problem(() => Response.json({ choices: [{ message: { content: null } }] }))).toBe(
      'answer',
    );
    expect(await problem(() => Promise.reject(new TypeError('offline')))).toBe('unreachable');
    const late = new DOMException('too late', 'TimeoutError');
    expect(await problem(() => Promise.reject(late))).toBe('answer');
  });

  it('marks an answer that was cut off', async () => {
    const { ai } = provider(() =>
      Response.json({ choices: [{ message: { content: 'Good' }, finish_reason: 'length' }] }),
    );
    expect(await ai.complete(prompt, signal)).toBe('Good […]');
  });
});
