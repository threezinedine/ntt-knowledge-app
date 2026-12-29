import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useSyncStatus } from '../../api/queries';
import { useI18n } from '../../i18n/context';
import { isNativeApp } from '../readOnly';
import { defaultHubUrl, ServerForm } from './ServerForm';
import { ExportPanel } from './ExportPanel';
import { SyncPanel } from './SyncDialog';
import { UnreachableCard } from './UnreachableCard';
import { describeSync } from './stateLabel';
import type { SyncAction } from './syncStore';

/** Navigation state that starts a push or pull on arrival (the Sync commands on the phone). */
export interface ServerPageState {
  syncAction?: SyncAction;
}

/**
 * The Server tab (phone-sized screens and the phone app): the hub's address,
 * then where this device stands with a big Pull. The phone app opens here
 * until it is connected.
 */
export function ServerPage() {
  const { t } = useI18n();
  const status = useSyncStatus();
  const location = useLocation();
  const navigate = useNavigate();
  const pullOnly = isNativeApp();
  const data = status.data;
  const described = data === undefined ? null : describeSync(t, data);
  const state = described?.state;
  const stateLabel = described?.label ?? '';

  // An action asked for on arrival runs once: it is taken out of the history
  // entry, or a pull (which reloads the page) would start again after the reload.
  const [pending, setPending] = useState<{ action: SyncAction; id: string } | null>(null);
  const asked = (location.state as ServerPageState | null)?.syncAction;
  if (asked !== undefined && pending?.id !== location.key && data?.connected !== false) {
    setPending({ action: asked, id: location.key });
  }
  // Disconnected meanwhile: nothing left to run it on.
  if (data?.connected === false && pending !== null) setPending(null);
  useEffect(() => {
    if (asked !== undefined) void navigate(location.pathname, { replace: true, state: null });
  }, [asked, location.pathname, navigate]);

  return (
    <div className="phone-pane server-page">
      <h1>{t('server.title')}</h1>
      <p className="muted">{t('server.intro')}</p>
      {data === undefined ? (
        <p className="muted">{t('common.loading')}</p>
      ) : (
        <>
          {pullOnly && state === 'offline' && (
            <UnreachableCard busy={status.isFetching} retry={() => void status.refetch()} />
          )}
          <section className="server-card" aria-label={t('sync.serverAddress')}>
            <ServerForm
              // A new link (or a changed address) starts the form again from the saved one.
              key={data.connected ? data.hubUrl : 'new'}
              initialUrl={data.connected ? data.hubUrl : defaultHubUrl(window.location)}
              deviceName={data.connected ? data.deviceName : data.suggestedName}
              connected={data.connected}
            />
          </section>
          {data.connected && (
            <section className="server-card" aria-labelledby="server-status-title">
              <h2 id="server-status-title">{t('server.status')}</h2>
              {/* A coloured dot and the words: the state never rests on colour alone. */}
              <p className="server-state" data-testid="server-state">
                <span className={`status-dot sync-${state ?? 'off'}`} aria-hidden="true" />
                {stateLabel}
              </p>
              <SyncPanel
                key={pending?.id ?? 'idle'}
                status={data}
                initialAction={pending?.action ?? null}
                pullOnly={pullOnly}
                inPage
              />
            </section>
          )}
          {/* Only the app's native HTTP can reach a second hub (no CORS on hubs). */}
          {pullOnly && <ExportPanel />}
        </>
      )}
    </div>
  );
}
