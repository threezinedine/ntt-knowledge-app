import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import { useI18n } from '../../i18n/context';
import { openTailscale } from './tailscale';

/** Tailscale needs a moment after it is switched on: a second try follows the first. */
const TRIES_ON_RETURN = 2;
const NEXT_TRY_MS = 3_000;

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/**
 * Phone app: the server didn't answer. The app can't tell "Tailscale is off"
 * from "the server is off", so it suggests the first (the usual reason) and
 * names the second. Tries again by itself when the user comes back to the app
 * or the network returns. Without any network it doesn't blame Tailscale.
 */
export function UnreachableCard({ busy, retry }: { busy: boolean; retry: () => void }) {
  const { t } = useI18n();
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  const [cantOpen, setCantOpen] = useState(false);
  // Tries still owed after coming back: one at once, one a little later. Each waits
  // for the attempt under way to end: an address that doesn't answer takes seconds.
  const [owed, setOwed] = useState(0);
  const tryAgain = useEffectEvent(retry);

  useEffect(() => {
    const back = () => {
      setOwed(document.visibilityState === 'visible' ? TRIES_ON_RETURN : 0);
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('online', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('online', back);
    };
  }, []);

  // Once the server answers this card is gone, and the rest with it.
  useEffect(() => {
    if (busy || owed === 0) return;
    const timer = setTimeout(
      () => {
        setOwed(owed - 1);
        tryAgain();
      },
      owed === TRIES_ON_RETURN ? 0 : NEXT_TRY_MS,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [busy, owed]);

  return (
    <section className="server-card unreachable-card" aria-labelledby="unreachable-title">
      <div className="unreachable-text" role="status">
        <h2 id="unreachable-title">
          {t(online ? 'server.unreachable.title' : 'server.unreachable.noNetwork')}
        </h2>
        <p className="muted">
          {t(online ? 'server.unreachable.hint' : 'server.unreachable.noNetworkHint')}
        </p>
      </div>
      {cantOpen && (
        <p className="error server-probe" role="alert">
          {t('server.unreachable.cantOpen')}
        </p>
      )}
      <div className="unreachable-actions">
        {online && (
          <button
            type="button"
            className="primary"
            onClick={() => {
              setCantOpen(false);
              void openTailscale().then((opened) => {
                setCantOpen(!opened);
              });
            }}
          >
            {t('server.unreachable.open')}
          </button>
        )}
        <button type="button" className="subtle" disabled={busy} onClick={retry}>
          {t(busy ? 'server.unreachable.trying' : 'server.unreachable.retry')}
        </button>
      </div>
    </section>
  );
}
