import {
  AI_REVIEW_PICKS,
  AI_REVIEW_PROBLEMS,
  fullName,
  idSchema,
  snapshotSchema,
  type AiReviewProblem,
  type LevelConfig,
} from '@km/core';
import { transaction, type Database, type SettingsRepository } from '@km/engine';
import { z } from 'zod';
import type { AiReviewRepository } from '../repositories/aiReviewRepository.js';
import type { HubRepository } from '../repositories/hubRepository.js';
import { buildReviewPrompt, readMaterial } from './material.js';
import { pickNote } from './pick.js';
import { AiError, type AiProvider } from './provider.js';

const TICK_MS = 5 * 60_000;
/** After a failure (or a run cut short), this long until the next try. */
const RETRY_MS = 60 * 60_000;
/** Requests a day, failed ones included: what a day can cost at most. */
const MAX_CALLS = 8;
/** A note the AI refused while answering for another is left alone this long, unless it changes. */
const REFUSED_MS = 14 * 24 * 60 * 60_000;
/** A stored day further ahead than this was written under a wrong clock. */
const WRONG_CLOCK_MS = 7 * 24 * 60 * 60_000;
/** What is kept of an answer that runs on. */
const MAX_REVIEW = 20_000;

/** One note's trouble, maybe (too long, refused content); the others say it's the whole service. */
const NOTE_PROBLEMS: ReadonlySet<AiReviewProblem> = new Set(['answer', 'settings']);

const STATE_KEY = 'aiReviewRun';
const stateSchema = z.object({
  /** The day it is about, by the server's clock. */
  day: z.string(),
  /** Picks still to do that day. */
  left: z.array(z.enum(AI_REVIEW_PICKS)),
  /** The notes reviewed that day. */
  done: z.array(idSchema),
  problem: z.enum(AI_REVIEW_PROBLEMS).nullable(),
  /** Requests made that day, and when the last one was. */
  calls: z.number().int(),
  at: z.number(),
  /** Which service and key that was: others start afresh. */
  service: z.string(),
  /** Notes that failed: left alone for the rest of that day, and then up to `until`. */
  refused: z.array(z.object({ nodeId: idSchema, fingerprint: z.string(), until: z.number() })),
});
type State = z.infer<typeof stateSchema>;

function readState(settings: SettingsRepository): State | null {
  const raw = settings.get(STATE_KEY);
  if (raw === undefined) return null;
  try {
    return stateSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Why the last run stopped short, for the devices to show. */
export const lastProblem = (settings: SettingsRepository): AiReviewProblem | null =>
  readState(settings)?.problem ?? null;

const two = (n: number) => String(n).padStart(2, '0');
const dayOf = (at: Date) =>
  `${String(at.getFullYear())}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;

export interface AiReviewerOptions {
  db: Database;
  hub: Pick<HubRepository, 'snapshot'>;
  reviews: AiReviewRepository;
  settings: SettingsRepository;
  provider: AiProvider;
  /** Differs for another address, key or model (a hash: it is stored). */
  service: string;
  levelConfig: LevelConfig;
  /** From this hour on, by the server's clock (0-23). */
  hour: number;
  /** What the reviews are written in, e.g. "Vietnamese". */
  language: string;
  now?: () => number;
  random?: () => number;
  log?: {
    info: (data: object, message: string) => void;
    warn: (data: object, message: string) => void;
  };
}

/**
 * Once a day, from `hour` on, has the AI review up to three notes of the
 * newest version (see pick.ts). A server that was off at that hour catches up
 * later that day. Every request is written down before it is sent, so neither
 * restarts nor a full disk can make a day cost more than `MAX_CALLS`.
 */
export function createAiReviewer(options: AiReviewerOptions) {
  const { db, hub, reviews, settings, provider, service, levelConfig, hour, language } = options;
  const { log } = options;
  const now = options.now ?? Date.now;
  const stopping = new AbortController();
  const stopped = () => stopping.signal.aborted;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | null = null;

  const save = (state: State) => {
    settings.set(STATE_KEY, JSON.stringify(state));
  };

  /** What is to be done now, if anything. */
  function due(): State | null {
    const at = new Date(now());
    const day = dayOf(at);
    const stored = readState(settings);
    // Another service or key (the old one was refused, say): a clean slate, but
    // what is reviewed today stays done.
    const kept =
      stored === null || stored.service === service
        ? stored
        : { ...stored, service, calls: 0, at: 0, refused: [] };
    if (kept !== null && kept.day > day && kept.day <= dayOf(new Date(now() + WRONG_CLOCK_MS)))
      return null;
    let state: State;
    if (kept?.day === day) state = kept;
    else if (at.getHours() >= hour) {
      state = {
        day,
        left: [...AI_REVIEW_PICKS],
        done: [],
        problem: null,
        calls: 0,
        at: 0,
        service,
        refused: (kept?.refused ?? []).filter(
          (r) => r.until > now() && r.until <= now() + REFUSED_MS,
        ),
      };
    } else if (kept?.day === dayOf(new Date(now() - 24 * 60 * 60_000))) {
      state = kept; // yesterday's unfinished ones, until today's hour
    } else return null;
    if (state.left.length === 0 || state.calls >= MAX_CALLS) return null;
    if (now() - state.at < RETRY_MS) return null;
    return state;
  }

  async function review(state: State): Promise<void> {
    const latest = await hub.snapshot();
    if (!latest || stopped()) return; // nothing pushed yet: look again later
    const notes = readMaterial(snapshotSchema.parse(JSON.parse(latest.json)), levelConfig);
    // Failed in this run: the note's fault only if the AI then answers for another.
    let suspects: State['refused'] = [];
    let pick = state.left[0];
    while (pick !== undefined) {
      const current = pick;
      const refused = new Set(state.refused.map((r) => `${r.nodeId} ${r.fingerprint}`));
      const note = pickNote(
        pick,
        notes.filter((n) => !refused.has(`${n.node.id} ${n.fingerprint}`)),
        reviews.last(),
        new Set(state.done),
        now(),
        options.random,
      );
      let text = '';
      if (note) {
        if (state.calls >= MAX_CALLS) return;
        state.calls += 1;
        state.at = now();
        save(state); // first: a request that can't be written down isn't sent
        try {
          text = await provider.complete(buildReviewPrompt(note, language), stopping.signal);
        } catch (error) {
          if (stopped()) return; // shutting down, no failure
          state.problem = error instanceof AiError ? error.problem : 'answer';
          log?.warn({ err: error, problem: state.problem }, 'AI review failed');
          const ofNote = NOTE_PROBLEMS.has(state.problem);
          if (ofNote) {
            const suspect = { nodeId: note.node.id, fingerprint: note.fingerprint, until: 0 };
            suspects.push(suspect);
            state.refused.push(suspect);
          }
          save(state);
          // Another note tells whether it was that one; a second failure: not now.
          if (ofNote && suspects.length < 2) continue;
          return;
        }
        for (const suspect of suspects) suspect.until = now() + REFUSED_MS;
        suspects = [];
        state.done.push(note.node.id);
        state.problem = null;
      }
      state.left = state.left.slice(1);
      transaction(db, () => {
        if (note) {
          reviews.add({
            nodeId: note.node.id,
            nodeTitle: fullName(note.node),
            pick: current,
            text: text.slice(0, MAX_REVIEW),
            model: provider.model,
            version: latest.head.version,
            fingerprint: note.fingerprint,
          });
        }
        save(state);
      });
      pick = state.left[0];
    }
    log?.info({ notes: state.done.length, version: latest.head.version }, 'AI review: done today');
  }

  /** Does what is due now, if anything. Never throws: trouble here mustn't stop the hub. */
  async function runDue(): Promise<void> {
    try {
      const state = due();
      if (state) await review(state);
    } catch (error) {
      log?.warn({ err: error }, 'AI review: stopped by an error');
    }
  }

  const tick = (): Promise<void> => {
    // Cleared in `finally` (always later): runDue may be over before it is stored here.
    running ??= runDue().finally(() => {
      running = null;
    });
    return running;
  };

  return {
    tick,
    start(): void {
      void tick();
      timer = setInterval(() => void tick(), TICK_MS);
      timer.unref();
    },
    /** Waits for a request on its way to be dropped, so the database can be closed. */
    async stop(): Promise<void> {
      clearInterval(timer);
      stopping.abort();
      await running;
    },
  };
}
