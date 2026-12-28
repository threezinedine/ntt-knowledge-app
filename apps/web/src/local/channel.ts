import type { FromWorker, ToWorker } from './protocol';

/** What the channel needs of a Worker (a fake one in tests). */
export interface WorkerLike {
  postMessage(message: ToWorker, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent<FromWorker>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
}

/** The Worker's answers to the page's calls (each carries the call's id). */
type Reply = Exclude<FromWorker, { type: 'ready' } | { type: 'fetch' } | { type: 'changed' }>;

const isReply = (msg: FromWorker): msg is Reply =>
  msg.type !== 'ready' && msg.type !== 'fetch' && msg.type !== 'changed';

export const WORKER_STOPPED = 'The local database stopped';

/**
 * Calls into the engine Worker, each answered by the reply with its id. Once
 * the Worker dies (it failed to load, the browser killed it, a message
 * couldn't be read), every call still waiting fails, and every later call
 * fails at once: nothing will ever answer them. No time limits: a big pull
 * may rightly take long.
 */
export function createWorkerChannel(
  worker: WorkerLike,
  handlers: {
    /** Messages that aren't replies: ready, fetch, changed. */
    onMessage: (msg: Exclude<FromWorker, Reply>) => void;
    /** The Worker is gone (called once). */
    onDead: () => void;
  },
) {
  let seq = 0;
  let dead = false;
  const pending = new Map<number, { resolve: (m: Reply) => void; reject: (e: Error) => void }>();

  const die = () => {
    if (dead) return;
    dead = true;
    for (const { reject } of pending.values()) reject(new Error(WORKER_STOPPED));
    pending.clear();
    handlers.onDead();
  };

  worker.onerror = (event) => {
    event.preventDefault();
    die();
  };
  worker.onmessageerror = () => {
    die();
  };
  worker.onmessage = (event) => {
    const msg = event.data;
    if (!isReply(msg)) {
      handlers.onMessage(msg);
      return;
    }
    const waiting = pending.get(msg.id);
    pending.delete(msg.id);
    waiting?.resolve(msg);
  };

  return {
    /** Fire and forget (init, fetch results). */
    send(message: ToWorker, transfer: Transferable[] = []): void {
      if (!dead) worker.postMessage(message, transfer);
    },

    call<T extends Reply>(
      make: (id: number) => ToWorker,
      transfer: Transferable[] = [],
    ): Promise<T> {
      if (dead) return Promise.reject(new Error(WORKER_STOPPED));
      return new Promise<T>((resolve, reject) => {
        const id = ++seq;
        pending.set(id, {
          resolve: (m) => {
            resolve(m as T);
          },
          reject,
        });
        try {
          worker.postMessage(make(id), transfer);
        } catch (error) {
          pending.delete(id);
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    },

    isDead: (): boolean => dead,
  };
}

export type WorkerChannel = ReturnType<typeof createWorkerChannel>;
