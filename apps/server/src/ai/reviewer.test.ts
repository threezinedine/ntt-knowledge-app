import {
  levelConfigSchema,
  type AiReviewAnswer,
  type AiReviewList,
  type DeviceAiReviews,
} from '@km/core';
import { createSettingsRepository } from '@km/engine';
import { createTestApp as createDevice, type TestApp as Device } from '@km/engine/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAiReviewRepository } from '../repositories/aiReviewRepository.js';
import { createHubRepository } from '../repositories/hubRepository.js';
import { createTestApp, injectFetch, type TestApp as Hub } from '../testing/testApp.js';
import { AiError, type AiPrompt } from './provider.js';
import { createAiReviewer } from './reviewer.js';

const HUB_URL = 'http://hub.test:4317';
const HOUR = 60 * 60_000;

let hub: Hub;
let device: Device;
let online: boolean;
let clock: number;
let asked: AiPrompt[];
let answer: (prompt: AiPrompt) => string;
/** Set: a request never comes back by itself; called once it is made. */
let hang: (() => void) | null;

beforeEach(async () => {
  hub = await createTestApp({ ai: { hour: 6, ask: (id) => reviewer().ask(id) } });
  online = true;
  const toHub = injectFetch(() => hub.app);
  device = await createDevice({
    fetch: (url, init) => (online ? toHub(url, init) : Promise.reject(new TypeError('offline'))),
  });
  await device.request('POST', '/api/sync/connect', { hubUrl: HUB_URL, deviceName: 'PC' });
  clock = new Date(2026, 5, 1, 7).getTime(); // 7:00, by the server's clock
  asked = [];
  hang = null;
  answer = () => '## Overall\nFine.';
});
afterEach(async () => {
  await Promise.all([hub.close(), device.close()]);
});

const reviewer = (service = 'one') => {
  const ctx = { db: hub.db, now: () => clock, newId: () => crypto.randomUUID() };
  return createAiReviewer({
    db: hub.db,
    service,
    hub: createHubRepository(ctx),
    reviews: createAiReviewRepository(ctx),
    settings: createSettingsRepository(ctx),
    provider: {
      model: 'test-model',
      complete: (prompt, signal) => {
        asked.push(prompt);
        return new Promise((resolve, reject) => {
          if (!hang) {
            resolve(answer(prompt));
            return;
          }
          signal.addEventListener('abort', () => {
            reject(new AiError('unreachable', 'aborted'));
          });
          hang();
        });
      },
    },
    levelConfig: levelConfigSchema.parse({
      levelThresholds: [20],
      bottlenecks: [{ level: 1, content: 0, whys: 1000, notes: 1 }],
    }),
    hour: 6,
    language: 'Vietnamese',
    now: () => clock,
    random: () => 0,
  });
};
const node = async (title: string, content = '', tagIds: string[] = []) => {
  device.tick();
  return (await device.request<{ id: string }>('POST', '/api/nodes', { title, content, tagIds }))
    .body.id;
};
const push = () => device.request('POST', '/api/sync/push', { force: true });
const list = async (query = '') =>
  (await hub.request<AiReviewList>('GET', `/api/hub/ai-reviews${query}`)).body;
const onDevice = async (query = '') =>
  (await device.request<DeviceAiReviews>('GET', `/api/ai-reviews${query}`)).body;

describe('the daily AI review', () => {
  it('reviews three notes of the newest version, one in each way, once a day', async () => {
    const tag = (await device.request<{ id: string }>('POST', '/api/tags', { name: 'CPU' })).body;
    await node('Chance', 'some text');
    const stuck = await node('Stuck', 'some text', [tag.id]);
    await node('Stuck but empty', '', [tag.id]);
    const recent = await node('Latest', 'some text');
    await push();

    const r = reviewer();
    await r.tick();
    const { enabled, problem, reviews } = await list();
    expect({ enabled, problem }).toEqual({ enabled: true, problem: null });
    expect(reviews.map((x) => [x.pick, x.nodeTitle]).sort()).toEqual([
      ['random', 'Chance'],
      ['recent', 'Latest'],
      ['stuck', 'Stuck'],
    ]);
    expect(reviews[0]).toMatchObject({ model: 'test-model', version: 1, createdAt: clock });
    expect((await list(`?nodeId=${stuck}`)).reviews).toHaveLength(1);

    await r.tick();
    await reviewer().tick(); // restarted
    expect(asked).toHaveLength(3);

    // The next day: only what changed since.
    clock += 24 * HOUR;
    await device.request('PATCH', `/api/nodes/${recent}`, { content: 'better text' });
    await push();
    await r.tick();
    expect(asked).toHaveLength(4);
    expect((await list(`?nodeId=${recent}`)).reviews.map((x) => x.version)).toEqual([2, 1]);
  });

  it('sends the text, the links with their notes, and the 5 Whys; changes nothing', async () => {
    const a = await node('Cache', 'Keeps lines close.');
    const b = await node('RAM', 'Main   memory.');
    await device.request('POST', '/api/edges', { fromId: a, toId: b, name: 'FASTER_THAN' });
    await device.request('POST', `/api/nodes/${a}/whys`, {
      summary: 'First look',
      whys: [
        { question: 'Why fast?', answer: 'It is near', children: [{ question: 'Why near?' }] },
      ],
    });
    await push();
    const before = await hub.request('GET', '/api/hub/head');
    await reviewer().tick();

    const cache = asked.find((p) => p.user.startsWith('# Note: Cache'));
    expect(cache?.system).toContain('Write in Vietnamese');
    expect(cache?.system).toContain('everyday words');
    expect(cache?.user).toContain('Keeps lines close.');
    expect(cache?.user).toContain('- Cache -[FASTER_THAN]-> RAM\n  (about RAM: Main memory.)');
    expect(cache?.user).toContain(
      '## Session 1: First look\n1. Why: Why fast?\n   My answer: It is near',
    );
    expect(cache?.user).toContain('1.1. Why: Why near?\n   My answer: (not answered)');
    expect(asked.find((p) => p.user.startsWith('# Note: RAM'))?.user).toContain(
      '- Cache -[FASTER_THAN]-> RAM',
    );
    expect(await hub.request('GET', '/api/hub/head')).toEqual(before);
    expect((await device.request('GET', '/api/sync/status')).body).toMatchObject({
      localChanged: false,
    });
  });

  it('waits for its hour, and for something to be pushed', async () => {
    const r = reviewer();
    await r.tick(); // nothing pushed yet
    await node('A', 'text');
    await push();
    clock = new Date(2026, 5, 2, 5, 59).getTime();
    await r.tick();
    expect(asked).toHaveLength(0);
    clock += 60_000;
    await r.tick();
    expect(asked).toHaveLength(1); // one note worth it: one review
  });

  it('after a failure says why, and tries again an hour later, restarted or not', async () => {
    await node('A', 'text');
    await node('B', 'text');
    await push();
    answer = () => {
      if (asked.length > 1) throw new AiError('balance', 'no credit');
      return 'Fine.';
    };
    await reviewer().tick();
    expect(await list()).toMatchObject({ problem: 'balance', reviews: [{ nodeTitle: 'B' }] });
    for (let i = 0; i < 5; i++) await reviewer().tick();
    expect(asked).toHaveLength(2); // restarts change nothing

    clock += HOUR;
    answer = () => 'Fine.';
    await reviewer().tick();
    const { problem, reviews } = await list();
    expect(problem).toBeNull();
    expect(reviews.map((x) => x.nodeTitle)).toEqual(['A', 'B']);
  });

  it('with another key or service it tries at once', async () => {
    await node('A', 'text');
    await push();
    answer = () => {
      throw new AiError('key', 'refused');
    };
    await reviewer().tick();
    answer = () => 'Fine.';
    await reviewer('two').tick();
    expect(await list()).toMatchObject({ problem: null, reviews: [{ nodeTitle: 'A' }] });
  });

  it('a note the AI refuses does not keep the others from being reviewed', async () => {
    for (const title of ['A', 'B', 'C']) await node(title, 'text');
    const poison = await node('Poison', 'text');
    await push();
    answer = (prompt) => {
      if (prompt.user.startsWith('# Note: Poison')) throw new AiError('settings', '400');
      return 'Fine.';
    };
    const r = reviewer();
    await r.tick();
    expect((await list()).problem).toBeNull();
    expect((await list()).reviews.map((x) => x.nodeTitle)).toContain('C');
    const poisoned = () => asked.filter((p) => p.user.startsWith('# Note: Poison')).length;
    expect(poisoned()).toBe(1);
    for (let i = 0; i < 5; i++) {
      clock += 24 * HOUR;
      await r.tick();
    }
    expect(poisoned()).toBe(1);

    clock += 24 * HOUR;
    await device.request('PATCH', `/api/nodes/${poison}`, { content: 'other text' });
    await push();
    await r.tick();
    expect(poisoned()).toBe(2); // changed: worth another try
  });

  it('a refused note gets another try after two weeks', async () => {
    await node('Good', 'text');
    await node('Poison', 'text');
    await push();
    answer = (prompt) => {
      if (prompt.user.startsWith('# Note: Poison')) throw new AiError('settings', '400');
      return 'Fine.';
    };
    await reviewer().tick();
    expect(asked).toHaveLength(2);
    clock += 13 * 24 * HOUR;
    await reviewer().tick();
    expect(asked).toHaveLength(2);
    clock += 24 * HOUR;
    await reviewer().tick();
    expect(asked).toHaveLength(3);
  });

  it('two failures in a row end the run; a bad day at the service shelves no note', async () => {
    for (let i = 0; i < 10; i++) await node(`N${String(i)}`, 'text');
    await push();
    answer = () => {
      throw new AiError('answer', 'timed out');
    };
    await reviewer().tick();
    expect(asked).toHaveLength(2);
    for (let i = 0; i < 5; i++) {
      clock += HOUR;
      await reviewer().tick();
    }
    expect(asked).toHaveLength(8);

    answer = () => 'Fine.';
    clock += 24 * HOUR;
    await reviewer().tick();
    expect((await list()).reviews.map((x) => x.nodeTitle)).toContain('N9'); // the latest, failed first
  });

  it('a day stored under a wrong clock blocks nothing once the clock is right', async () => {
    const right = clock;
    await node('Empty');
    await push();
    clock = new Date(2036, 5, 1, 7).getTime();
    await reviewer().tick(); // nothing to ask about: only the day is stored
    expect(asked).toHaveLength(0);
    clock = right;
    await node('A', 'text');
    await push();
    await reviewer().tick();
    expect(asked).toHaveLength(1);
  });

  it('a day never costs more than eight requests', async () => {
    for (let i = 0; i < 12; i++) await node(`N${String(i)}`, 'text');
    await push();
    for (const problem of ['settings', 'key'] as const) {
      asked = [];
      answer = () => {
        throw new AiError(problem, 'refused');
      };
      for (let i = 0; i < 16; i++) {
        await reviewer(problem).tick(); // 7:00 to 22:00, a restart each hour
        clock += HOUR;
      }
      expect(asked).toHaveLength(8);
      clock += 8 * HOUR; // 7:00 the next day
    }
  });

  it('sends nothing it cannot write down, and its trouble never gets out', async () => {
    await node('A', 'text');
    await push();
    hub.db.exec(`
      CREATE TRIGGER full_i BEFORE INSERT ON device_settings BEGIN SELECT RAISE(ABORT, 'disk full'); END;
      CREATE TRIGGER full_u BEFORE UPDATE ON device_settings BEGIN SELECT RAISE(ABORT, 'disk full'); END;`);
    await reviewer().tick();
    await reviewer().tick();
    expect(asked).toHaveLength(0);

    // Only the review itself can't be kept: asked once, not at every restart.
    hub.db.exec(`
      DROP TRIGGER full_i; DROP TRIGGER full_u;
      CREATE TRIGGER full BEFORE INSERT ON ai_reviews BEGIN SELECT RAISE(ABORT, 'disk full'); END;`);
    for (let i = 0; i < 5; i++) await reviewer().tick();
    expect(asked).toHaveLength(1);
  });

  it('stopped in the middle of a request, it is not sent again at the next start', async () => {
    await node('A', 'text');
    await push();
    let asking: () => void = () => undefined;
    const started = new Promise<void>((resolve) => (asking = resolve));
    hang = asking;
    const r = reviewer();
    r.start();
    await started;
    await r.stop();
    hang = null;
    await reviewer().tick();
    expect(asked).toHaveLength(1);
    expect((await list()).problem).toBeNull();
    clock += HOUR;
    await reviewer().tick();
    expect((await list()).reviews).toHaveLength(1);
  });

  it('a late failure is made up for after midnight; a clock set back starts nothing', async () => {
    await node('A', 'text');
    await push();
    clock = new Date(2026, 5, 1, 23, 30).getTime();
    answer = () => {
      throw new AiError('busy', 'try later');
    };
    const r = reviewer();
    await r.tick();
    answer = () => 'Fine.';
    clock += HOUR; // 0:30
    await r.tick();
    expect((await list()).reviews).toHaveLength(1);

    await node('B', 'text');
    await push();
    clock = new Date(2026, 4, 30, 7).getTime(); // before the last run's day
    await r.tick();
    expect(asked).toHaveLength(2);
  });
});

describe('a review asked for on a note’s page', () => {
  const ask = (nodeId: string) =>
    device.request<AiReviewAnswer>('POST', '/api/ai-reviews', { nodeId });

  it('reviews that note at once, as last pushed, and keeps it; the note stays as it is', async () => {
    const a = await node('A', 'old text');
    await node('B', 'text');
    await push();
    await device.request('PATCH', `/api/nodes/${a}`, { content: 'new text' });
    const before = (await device.request('GET', `/api/nodes/${a}`)).body;

    const { status, body } = await ask(a);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      problem: null,
      review: { nodeId: a, pick: 'asked', version: 1, text: '## Overall\nFine.' },
    });
    expect(asked[0]?.user).toContain('old text');
    expect((await onDevice(`?nodeId=${a}`))?.reviews).toEqual([body.review]);
    expect((await device.request('GET', `/api/nodes/${a}`)).body).toEqual(before);

    await ask(a); // again, though nothing changed: it was asked for
    expect((await onDevice(`?nodeId=${a}`))?.reviews).toHaveLength(2);

    // The daily run counts it as reviewed, and isn't used up by it.
    await reviewer().tick();
    expect(
      (await list()).reviews.filter((r) => r.pick !== 'asked').map((r) => r.nodeTitle),
    ).toEqual(['B']);
  });

  it('says why there is none, without asking the AI', async () => {
    const empty = await node('Empty');
    expect((await ask(empty)).body).toEqual({ review: null, problem: 'notPushed' });
    await push();
    expect((await ask(empty)).body).toEqual({ review: null, problem: 'empty' });
    const later = await node('Later', 'text');
    expect((await ask(later)).body).toEqual({ review: null, problem: 'notPushed' });
    expect(asked).toHaveLength(0);

    await push();
    answer = () => {
      throw new AiError('balance', 'no credit');
    };
    expect((await ask(later)).body).toEqual({ review: null, problem: 'balance' });
    expect((await list()).problem).toBeNull(); // that is the daily run's

    const off = await createTestApp();
    expect((await off.request('POST', '/api/hub/ai-reviews', { nodeId: later })).body).toEqual({
      review: null,
      problem: 'off',
    });
    expect((await off.request('POST', '/api/hub/ai-reviews', { nodeId: 'x' })).status).toBe(400);
    await off.close();
  });

  it('twenty a day at most, failed ones and restarts included', async () => {
    const a = await node('A', 'text');
    await push();
    for (let i = 0; i < 20; i++) {
      answer = () => {
        if (i % 2) throw new AiError('answer', 'nothing');
        return 'Fine.';
      };
      await ask(a); // a new reviewer each time
    }
    expect((await ask(a)).body).toEqual({ review: null, problem: 'limit' });
    expect(asked).toHaveLength(20);
    clock += 24 * HOUR;
    answer = () => 'Fine.';
    expect((await ask(a)).body.problem).toBeNull();
  });

  it('pressed twice it is sent once; stopping drops it', async () => {
    const a = await node('A', 'text');
    await push();
    let asking: () => void = () => undefined;
    const started = new Promise<void>((resolve) => (asking = resolve));
    hang = asking;
    const r = reviewer();
    const both = Promise.all([r.ask(a), r.ask(a)]);
    await started;
    await r.stop();
    expect(await both).toEqual([
      { review: null, problem: 'unreachable' },
      { review: null, problem: 'unreachable' },
    ]);
    expect(asked).toHaveLength(1);
    expect((await list()).reviews).toEqual([]);
  });
});

describe('GET /ai-reviews on a device', () => {
  it('shows the hub’s reviews, and the last ones fetched while it is out of reach', async () => {
    const a = await node('A', 'text');
    const b = await node('B', 'text');
    await push();
    await reviewer().tick();
    expect(await onDevice()).toMatchObject({ enabled: true, hour: 6, stale: false });
    expect((await onDevice())?.reviews).toHaveLength(2);
    expect((await onDevice(`?nodeId=${a}`))?.reviews).toHaveLength(1);

    online = false;
    expect(await onDevice()).toMatchObject({ stale: true });
    expect((await onDevice(`?nodeId=${b}`))?.reviews.map((r) => r.nodeTitle)).toEqual(['B']);

    // Linked to another hub, which then goes down: the old one's are not shown.
    online = true;
    await device.request('POST', '/api/sync/connect', {
      hubUrl: 'https://other.tail1.ts.net',
      deviceName: 'PC',
    });
    online = false;
    expect(await onDevice()).toBeNull();
  });

  it('keeps showing them when a proxy answers for a stopped hub', async () => {
    let down = false;
    const behind = await createDevice({
      fetch: (url, init) =>
        down
          ? Promise.resolve(new Response('bad gateway', { status: 502 }))
          : injectFetch(() => hub.app)(url, init),
    });
    await node('A', 'text');
    await push();
    await reviewer().tick();
    await behind.request('POST', '/api/sync/connect', { hubUrl: HUB_URL, deviceName: 'PC' });
    const get = async () => (await behind.request<DeviceAiReviews>('GET', '/api/ai-reviews')).body;
    expect(await get()).toMatchObject({ stale: false });
    down = true;
    expect(await get()).toMatchObject({ stale: true, reviews: [{ nodeTitle: 'A' }] });
    await behind.close();
  });

  it('is null without a hub, or with one too old to know them', async () => {
    const alone = await createDevice();
    const answer = await alone.request('GET', '/api/ai-reviews');
    expect(answer).toMatchObject({ status: 200, body: null });
    await alone.close();

    const old = await createDevice({
      fetch: (url, init) =>
        url.includes('ai-reviews')
          ? Promise.resolve(
              Response.json({ error: { code: 'NOT_FOUND', message: '' } }, { status: 404 }),
            )
          : injectFetch(() => hub.app)(url, init),
    });
    await old.request('POST', '/api/sync/connect', { hubUrl: HUB_URL, deviceName: 'PC' });
    expect((await old.request('GET', '/api/ai-reviews')).body).toBeNull();
    await old.close();
  });

  it('a hub without a key says so', async () => {
    const off = await createTestApp();
    expect((await off.request('GET', '/api/hub/ai-reviews')).body).toMatchObject({
      enabled: false,
      problem: null,
      reviews: [],
    });
    expect((await off.request('GET', '/api/hub/ai-reviews?nodeId=x')).status).toBe(400);
    await off.close();
  });
});
