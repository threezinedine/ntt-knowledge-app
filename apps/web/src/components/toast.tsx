import { useEffect, useState, useSyncExternalStore } from 'react';
import { Keys } from '../commands/Keys';

/** A button in the toast ("Undo"). */
export interface ToastAction {
  label: string;
  /** Its shortcut, to show (display only). */
  keys?: string;
  run: () => void;
}

/** One short, transient status message ("Link copied"). */
let message: { text: string; id: number; action?: ToastAction } | null = null;
let seq = 0;
const listeners = new Set<() => void>();

export function showToast(text: string, action?: ToastAction): void {
  message = { text, id: ++seq, ...(action ? { action } : {}) };
  for (const listener of listeners) listener();
}

function clear(id: number): void {
  if (message?.id !== id) return;
  message = null;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const MIN_MS = 4000;
const MAX_MS = 10_000;
/** About a reading pace: short messages get the minimum, long ones more. */
const MS_PER_CHAR = 60;
const FREE_CHARS = 40;

/** How long a toast stays: at least 4 s, longer for longer text, at most 10 s. */
export function toastDuration(text: string): number {
  const extra = Math.max(0, text.length - FREE_CHARS) * MS_PER_CHAR;
  return Math.min(MAX_MS, MIN_MS + extra);
}

/**
 * Mount once. Polite live region, so screen readers hear it too. The timer
 * pauses while a mouse pointer is over the toast and starts over when it
 * leaves. Touch never holds it: a tap fires no matching "leave", so a tapped
 * toast would otherwise stay up for good. The hold belongs to one toast: a
 * new message times out on its own.
 */
export function Toast() {
  const current = useSyncExternalStore(subscribe, () => message);
  const [heldId, setHeldId] = useState<number | null>(null);
  const held = current !== null && heldId === current.id;
  useEffect(() => {
    if (!current || held) return;
    const timer = setTimeout(
      () => {
        clear(current.id);
      },
      current.action ? MAX_MS : toastDuration(current.text),
    ); // a button needs time to reach
    return () => {
      clearTimeout(timer);
    };
  }, [current, held]);
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {current && (
        <div
          className="toast"
          onPointerEnter={(e) => {
            if (e.pointerType === 'mouse') setHeldId(current.id);
          }}
          onPointerLeave={() => {
            setHeldId(null);
          }}
          onFocus={() => {
            setHeldId(current.id);
          }}
          onBlur={() => {
            setHeldId(null);
          }}
        >
          {current.text}
          {current.action && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                clear(current.id);
                current.action?.run();
              }}
            >
              {current.action.label}
              {current.action.keys && <Keys binding={current.action.keys} />}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
