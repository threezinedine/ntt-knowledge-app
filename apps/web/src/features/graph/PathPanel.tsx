import type { PathStep } from '@km/core';
import { useEffect, useEffectEvent, useId, useRef } from 'react';
import { Link } from 'react-router';
import { modalDialogOpen } from '../../commands/dispatch';
import { useI18n } from '../../i18n/context';

/** Where Escape already means something else. */
const OWN_ESCAPE = 'input, textarea, dialog, [role="menu"], [role="dialog"], .graph-settings';

/**
 * The shortest path shown on the graph, spelled out: each note, and the link
 * that leads to the next (↑ when it is walked against its arrow). Escape or
 * the button closes it.
 */
export function PathPanel({
  fromId,
  toId,
  path,
  titleOf,
  asked,
  claimFocus,
  onClose,
}: {
  fromId: string;
  toId: string;
  /** Null: no chain of links joins the two. */
  path: readonly PathStep[] | null;
  titleOf: (id: string) => string;
  /** Goes up each time a path is asked for. */
  asked: number;
  /** True once per request: focus comes here (so it is read out), and goes back on closing. */
  claimFocus: () => boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const summaryId = useId();
  const ref = useRef<HTMLElement>(null);
  const returnTo = useRef<Element | null>(null);
  const takeFocus = useEffectEvent(() => {
    if (!claimFocus()) return;
    if (ref.current?.contains(document.activeElement) !== true) {
      returnTo.current = document.activeElement;
    }
    ref.current?.focus({ preventScroll: true });
  });
  useEffect(() => {
    takeFocus();
  }, [asked]);
  const closePath = () => {
    const had = ref.current?.contains(document.activeElement) === true;
    onClose();
    const back = returnTo.current;
    if (had && back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
  };
  const close = useEffectEvent(closePath);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || modalDialogOpen()) return;
      if (e.target instanceof Element && e.target.closest(OWN_ESCAPE)) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const ends = { from: titleOf(fromId), to: titleOf(toId) };
  return (
    <section
      ref={ref}
      tabIndex={-1}
      className="path-panel nowheel nopan"
      aria-label={t('path.title')}
      aria-describedby={summaryId}
    >
      <header>
        <p id={summaryId} role="status">
          {path === null
            ? t('path.none', ends)
            : t(path.length === 1 ? 'path.direct' : 'path.found', { ...ends, count: path.length })}
        </p>
        <button type="button" className="icon" aria-label={t('path.close')} onClick={closePath}>
          ✕
        </button>
      </header>
      {path !== null && (
        <ol>
          <li>
            <Link to={`/nodes/${fromId}`}>{ends.from}</Link>
          </li>
          {path.map((step) => (
            <li key={step.edge.id}>
              <span className="path-link">
                <span aria-hidden="true">{step.forward ? '↓' : '↑'}</span> {step.edge.name}
                <span className="visually-hidden">
                  {t(step.forward ? 'path.forward' : 'path.backward')}
                </span>
              </span>
              <Link to={`/nodes/${step.nodeId}`}>{titleOf(step.nodeId)}</Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
