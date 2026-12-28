import { isNativeApp } from '../features/readOnly';
import { createWorkerChannel, type WorkerChannel, type WorkerLike } from './channel';
import type { FetchInit, FetchResult, FromWorker, Storage, ToWorker } from './protocol';

/**
 * The page's side of the engine Worker (worker.ts): starts it once, sends it
 * the app's API requests, and runs its requests to the hub (so the phone
 * app's native HTTP is used). Everything else in the app talks to the
 * engine through api/client.ts.
 */

let channel: WorkerChannel | null = null;
let readyPromise: Promise<Storage> | null = null;
let storageNow: Storage | null = null;
const changeListeners = new Set<() => void>();
let engineDead = false;
const deadListeners = new Set<() => void>();

/**
 * Calls `listener` once the Worker dies, even after it was ready (the browser
 * killed it): every call fails from then on, so the app should offer a reload.
 * Called at once if it is dead already.
 */
export function onEngineDead(listener: () => void): () => void {
  if (engineDead) {
    listener();
    return () => undefined;
  }
  deadListeners.add(listener);
  return () => deadListeners.delete(listener);
}

function suggestedName(): string {
  if (isNativeApp()) return 'Phone';
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X|iPhone|iPad/.test(ua)
        ? 'Apple'
        : /Linux/.test(ua)
          ? 'Linux'
          : '';
  return os ? `${browser} on ${os}` : browser;
}

async function runFetch(url: string, init: FetchInit): Promise<FetchResult> {
  // A time limit of our own too: a native fetch may ignore the signal.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Timed out'));
    }, init.timeoutMs);
  });
  try {
    const res = await Promise.race([
      fetch(url, {
        method: init.method,
        headers: init.headers,
        body: init.body,
        credentials: 'omit',
        signal: AbortSignal.timeout(init.timeoutMs),
      }),
      timeout,
    ]);
    return { ok: res.ok, status: res.status, text: await Promise.race([res.text(), timeout]) };
  } catch (error) {
    return { ok: false, status: 0, text: '', error: String(error) };
  } finally {
    clearTimeout(timer);
  }
}

function start(): Promise<Storage> {
  if (readyPromise) return readyPromise;
  const worker = new Worker(new URL('./worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as WorkerLike;
  readyPromise = new Promise<Storage>((resolve) => {
    const ch = createWorkerChannel(worker, {
      onMessage: (msg) => {
        switch (msg.type) {
          case 'ready':
            storageNow = msg.storage;
            resolve(msg.storage);
            return;
          case 'fetch':
            void runFetch(msg.url, msg.init).then((result) => {
              ch.send({ type: 'fetchResult', id: msg.id, result });
            });
            return;
          case 'changed':
            wroteSomething = true;
            for (const l of changeListeners) l();
            return;
        }
      },
      // The Worker died (it failed to load, or the browser killed it): nothing
      // it owed will come, and the channel fails every call from now on.
      onDead: () => {
        resolve('failed');
        engineDead = true;
        for (const l of deadListeners) l();
      },
    });
    channel = ch;
    ch.send({ type: 'init', readOnly: isNativeApp(), suggestedName: suggestedName() });
  });
  // Ask the browser to keep this site's storage (no eviction under pressure).
  // Missing outside a secure context (plain http on another machine).
  void (navigator.storage as Partial<StorageManager> | undefined)?.persist?.().catch(() => false);
  return readyPromise;
}

async function call<T extends Exclude<FromWorker, { type: 'ready' | 'fetch' | 'changed' }>>(
  make: (id: number) => ToWorker,
  transfer: Transferable[] = [],
): Promise<T> {
  const storage = await start();
  if (storage === 'failed' || !channel) throw new Error('The local database is not open');
  return channel.call<T>(make, transfer);
}

/** Where this device's copy lives (see Storage). */
export const engineStorage = (): Promise<Storage> => start();

/** Only in memory: closing the page loses everything written. */
export const memoryOnly = (): boolean => storageNow === 'memory';

export async function engineRequest(
  method: string,
  path: string,
  body: unknown,
): Promise<{ status: number; body: unknown }> {
  const res = await call<Extract<FromWorker, { type: 'response' }>>((id) => ({
    type: 'request',
    id,
    method,
    path,
    body,
  }));
  return { status: res.status, body: res.body };
}

/** The whole database file, e.g. to save it to a file on disk. */
export async function exportDatabase(): Promise<Uint8Array> {
  const res = await call<Extract<FromWorker, { type: 'exported' }>>((id) => ({
    type: 'export',
    id,
  }));
  if (!res.bytes) throw new Error(res.error ?? 'Export failed');
  return res.bytes;
}

/** Replaces this device's copy with a database file. */
export async function importDatabase(bytes: Uint8Array): Promise<void> {
  const res = await call<Extract<FromWorker, { type: 'imported' }>>(
    (id) => ({ type: 'import', id, bytes }),
    [bytes.buffer],
  );
  if (res.error !== undefined) throw new Error(res.error);
}

export async function markdownFiles(): Promise<{ name: string; content: string }[]> {
  const res = await call<Extract<FromWorker, { type: 'markdownFiles' }>>((id) => ({
    type: 'markdown',
    id,
  }));
  if (res.error !== undefined) throw new Error(res.error);
  return res.files;
}

/**
 * Reloads the page once this tab's Worker has let go of the database file,
 * so the new page opens it at once (no "open in another tab" on a slow phone).
 */
const beforeReload = new Set<() => Promise<void>>();
/** Work to finish before the page reloads (e.g. the pending write to the file on disk). */
export function onBeforeReload(fn: () => Promise<void>): void {
  beforeReload.add(fn);
}

/**
 * True once reloadAfterClosing has started: the reload is on purpose (the
 * copy was just replaced by a pull or restore), so "Leave site?" must not ask.
 * The Worker is closing, so staying on this page would leave it broken.
 */
let reloading = false;
export const isReloading = (): boolean => reloading;

export async function reloadAfterClosing(): Promise<void> {
  reloading = true;
  try {
    for (const fn of beforeReload) await fn().catch(() => undefined);
    await Promise.race([
      call<Extract<FromWorker, { type: 'closed' }>>((id) => ({ type: 'close', id })),
      new Promise((resolve) => setTimeout(resolve, 2_000)),
    ]);
  } finally {
    window.location.reload();
  }
}

/** Has anything been written since this page opened? (Memory-only mode loses it on close.) */
let wroteSomething = false;
export const hasWritten = (): boolean => wroteSomething;

/** Called after every write that went through. */
export function onDataChanged(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

// End-to-end tests arrange data through the same API the app uses.
(window as unknown as { __kmEngine?: unknown }).__kmEngine = {
  request: engineRequest,
  exportDatabase,
};
