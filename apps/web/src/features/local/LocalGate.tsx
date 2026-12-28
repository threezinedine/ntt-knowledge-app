import { useEffect, useState, type ReactNode } from 'react';
import { hubPublicUrl } from '../../api/client';
import { useI18n } from '../../i18n/context';
import { engineStorage, isReloading, onEngineDead } from '../../local/engine';
import type { Storage } from '../../local/protocol';
import { isNativeApp, ReadOnlyContext } from '../readOnly';
import { dismissInsecure, insecureDismissed, showInsecureCard } from './insecure';

/**
 * Starts this device's copy of the graph (the engine Worker) next to the app.
 * There is no sign-in: the data is on this device.
 *
 * - An insecure address (plain http from another machine): the browser can't
 *   keep the data, so say where to go instead; continuing runs in memory.
 * - The file is held by another tab: say so (one tab at a time can open it).
 * - No file storage here (memory only): the app runs, with a warning that
 *   nothing is kept after closing.
 */
export function LocalGate({ children }: { children: ReactNode }) {
  const [insecure, setInsecure] = useState(() =>
    showInsecureCard({
      isSecureContext: window.isSecureContext,
      native: isNativeApp(),
      dismissed: insecureDismissed(),
    }),
  );
  if (insecure) {
    return (
      <InsecureCard
        onContinue={() => {
          dismissInsecure();
          setInsecure(false);
        }}
      />
    );
  }
  return <EngineGate>{children}</EngineGate>;
}

function EngineGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [storage, setStorage] = useState<Storage | null>(null);
  useEffect(() => {
    void engineStorage().then(setStorage);
    // The Worker may die after it was ready (the browser killed it): every
    // call fails from then on, so offer the reload rather than a broken app.
    return onEngineDead(() => {
      if (!isReloading()) setStorage('failed');
    });
  }, []);

  // The app shows at once (as it always did); its first answers wait for the engine.
  if (storage === 'busy' || storage === 'failed') {
    return (
      <main className="gate-page">
        <div className="gate-card">
          <span className="gate-logo" aria-hidden="true">
            ◆
          </span>
          <h1>{t(storage === 'busy' ? 'local.busyTitle' : 'local.failedTitle')}</h1>
          <p className="muted">{t(storage === 'busy' ? 'local.busy' : 'local.failed')}</p>
          <button
            type="button"
            onClick={() => {
              window.location.reload();
            }}
          >
            {t('local.retry')}
          </button>
        </div>
      </main>
    );
  }
  return (
    <ReadOnlyContext value={isNativeApp()}>
      {storage === 'memory' && (
        <p className="storage-warning" role="alert">
          {t('local.memoryOnly')}
        </p>
      )}
      {children}
    </ReadOnlyContext>
  );
}

/** Never redirects by itself: the data of another origin is another copy. */
function InsecureCard({ onContinue }: { onContinue: () => void }) {
  const { t } = useI18n();
  const [publicUrl, setPublicUrl] = useState<string | null>(null);
  useEffect(() => {
    void hubPublicUrl().then(setPublicUrl);
  }, []);
  return (
    <main className="gate-page">
      <div className="gate-card">
        <span className="gate-logo" aria-hidden="true">
          ◆
        </span>
        <h1>{t('local.insecureTitle')}</h1>
        <p className="muted">{t('local.insecure')}</p>
        <div className="gate-actions">
          {publicUrl !== null && (
            <a className="button primary" href={publicUrl}>
              {t('local.insecureOpen', { url: publicUrl })}
            </a>
          )}
          <button
            type="button"
            className={publicUrl !== null ? 'subtle' : undefined}
            onClick={onContinue}
          >
            {t('local.insecureContinue')}
          </button>
        </div>
      </div>
    </main>
  );
}
