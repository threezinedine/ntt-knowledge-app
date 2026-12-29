import { useCallback, useEffect, useRef, useState } from 'react';
import { isReloading } from '../local/engine';

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

/** Every mounted autosave's flush, so the app can save everything now. */
const flushers = new Set<() => Promise<boolean>>();

/**
 * Saves every pending edit now, skipping debounce and retry backoff: on
 * Ctrl+S, and before anything that reads or replaces the whole copy.
 */
export async function flushAllAutosaves(): Promise<boolean> {
  const results = await Promise.all([...flushers].map((flush) => flush()));
  return results.every(Boolean); // false: a save failed (it retries on its own)
}

export interface AutosaveOptions {
  /** Debounce after the last edit. */
  delayMs?: number;
  /** First retry delay after a failed save; doubles up to `maxRetryMs`. */
  retryMs?: number;
  maxRetryMs?: number;
  /** What is on screen can't be saved as it is (all of it, or a part that is left out): it counts as unsaved. */
  invalid?: boolean;
}

/**
 * Debounced autosave for a local draft.
 *
 * - `update(draft)` records the latest value and schedules a save.
 * - One save in flight at a time; edits made meanwhile are drained by the same
 *   loop, so the last write always wins.
 * - A failed save keeps its value (unless superseded) and retries with
 *   exponential backoff.
 * - Pending edits are flushed on unmount, when the page is hidden (tab switch,
 *   Android backgrounding) and on `pagehide`; leaving with unsaved edits
 *   triggers the browser's "leave site?" prompt.
 */
export function useAutosave<T>(
  save: (value: T) => Promise<unknown>,
  { delayMs = 500, retryMs = 2_000, maxRetryMs = 30_000, invalid = false }: AutosaveOptions = {},
) {
  const [status, setStatus] = useState<SaveStatus>('saved');
  const pending = useRef<{ value: T } | null>(null);
  /** The running save loop: a flush meanwhile waits for it (it drains new edits too). */
  const inFlight = useRef<Promise<boolean> | null>(null);
  /** For the retry timer: `flush` can't name itself in its own body. */
  const retry = useRef<() => Promise<boolean>>(() => Promise.resolve(true));
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const nextRetryMs = useRef(retryMs);
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  /**
   * Resolves once every edit so far is saved (true), or a save failed (false;
   * a retry is then scheduled).
   */
  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current);
    if (inFlight.current) return inFlight.current; // it picks up new edits too
    const take = () => {
      const next = pending.current;
      pending.current = null;
      return next;
    };
    const run = async (): Promise<boolean> => {
      for (let next = take(); next !== null; next = take()) {
        setStatus('saving');
        try {
          await saveRef.current(next.value);
        } catch (error) {
          console.error('Autosave failed', error);
          pending.current ??= next; // unless a newer edit superseded it
          setStatus('error');
          timer.current = setTimeout(() => void retry.current(), nextRetryMs.current);
          nextRetryMs.current = Math.min(nextRetryMs.current * 2, maxRetryMs);
          return false;
        }
      }
      nextRetryMs.current = retryMs;
      setStatus('saved');
      return true;
    };
    inFlight.current = run().finally(() => {
      inFlight.current = null;
    });
    return inFlight.current;
  }, [retryMs, maxRetryMs]);
  useEffect(() => {
    retry.current = flush;
  }, [flush]);

  const update = useCallback(
    (value: T) => {
      pending.current = { value };
      setStatus('dirty');
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), delayMs);
    },
    [delayMs, flush],
  );

  /** Forgets the edit that waits to be saved: what is typed since makes it a half-way state. */
  const drop = useCallback(() => {
    clearTimeout(timer.current);
    pending.current = null;
    if (!inFlight.current) setStatus('saved'); // else the running save says it
  }, []);

  const invalidRef = useRef(invalid);
  useEffect(() => {
    invalidRef.current = invalid;
  }, [invalid]);

  // Flush when the page goes away or into the background.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    const onPageHide = () => void flush();
    const flusher = async () => (await flush()) && !invalidRef.current;
    flushers.add(flusher);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      flushers.delete(flusher);
      clearTimeout(timer.current);
      void flush(); // unmount (e.g. navigating to another node)
    };
  }, [flush]);

  // Warn before closing/reloading with unsaved work.
  useEffect(() => {
    if (status === 'saved' && !invalid) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      // A pull or restore reloads on purpose: its data replaces this edit anyway.
      if (isReloading()) return;
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [status, invalid]);

  return {
    status: invalid && status === 'saved' ? ('dirty' as const) : status,
    update,
    drop,
    flush,
  };
}
