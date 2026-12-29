import { hubIsNewer, syncState, type HubVersion, type SyncStatus } from '@km/core';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { useIsMutating } from '@tanstack/react-query';
import {
  keys,
  useSyncDisconnect,
  useSyncPull,
  useSyncPush,
  useSyncStatus,
} from '../../api/queries';
import { suspendKeybindings } from '../../commands/dispatch';
import { showToast } from '../../components/toast';
import { useI18n } from '../../i18n/context';
import { defaultHubUrl, ServerForm } from './ServerForm';
import { recommendAction } from './recommend';
import { closeSyncDialog, type SyncAction } from './syncStore';
import { VersionHistory } from './VersionHistory';
import { useWhen } from './when';

const reasonOf = (err: unknown) => (err instanceof ApiError ? err.body?.error.reason : undefined);

/**
 * Connect to a hub, then push or pull by hand. Overwriting the other side
 * always asks first: pushing over a hub version this device hasn't pulled,
 * or pulling over changes the hub doesn't have.
 */
export function SyncDialog({
  action,
  pullOnly,
}: {
  action: SyncAction | null;
  /** The phone app: it reads a copy, so there is nothing to push. */
  pullOnly: boolean;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const status = useSyncStatus();
  // Not closed mid-push or mid-pull: its outcome (a confirm, an error) shows here.
  const busy = useIsMutating({ mutationKey: keys.sync }) > 0;
  useEffect(() => {
    ref.current?.showModal();
    return suspendKeybindings();
  }, []);

  return (
    <dialog
      ref={ref}
      className="dialog sync-dialog"
      aria-labelledby="sync-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) closeSyncDialog();
      }}
      // Pressed again and again, Escape closes it whatever onCancel says.
      onClose={() => {
        if (busy) ref.current?.showModal();
        else closeSyncDialog();
      }}
    >
      <h2 id="sync-dialog-title">{t('sync.title')}</h2>
      {status.data === undefined ? (
        <p className="muted">{t('common.loading')}</p>
      ) : status.data.connected ? (
        <SyncPanel status={status.data} initialAction={action} pullOnly={pullOnly} />
      ) : (
        <ConnectView suggestedName={status.data.suggestedName} />
      )}
    </dialog>
  );
}

function ConnectView({ suggestedName }: { suggestedName: string }) {
  const { t } = useI18n();
  const [initialUrl] = useState(() => defaultHubUrl(window.location));
  return (
    <>
      <p className="muted">{t('sync.connectIntro')}</p>
      <ServerForm
        initialUrl={initialUrl}
        deviceName={suggestedName}
        connected={false}
        // The address is already there: Enter (or a tap) connects.
        focusConnect={initialUrl !== ''}
        extraActions={
          <button type="button" onClick={closeSyncDialog}>
            {t('sync.close')}
          </button>
        }
      />
    </>
  );
}

type Confirm =
  | { kind: 'push'; hub: HubVersion }
  | { kind: 'pull'; hub: HubVersion | null }
  | { kind: 'disconnect' };

/**
 * Where this device stands against the hub, with Pull (and Push, off the
 * phone) and Disconnect. In the Sync dialog, and on the Server page (`inPage`:
 * no Close, a big Pull, the address form above it instead of folded in).
 */
export function SyncPanel({
  status,
  initialAction,
  pullOnly,
  inPage = false,
}: {
  status: Extract<SyncStatus, { connected: true }>;
  initialAction: SyncAction | null;
  pullOnly: boolean;
  inPage?: boolean;
}) {
  const { t, errorText } = useI18n();
  const when = useWhen();
  const push = useSyncPush();
  const pull = useSyncPull();
  const disconnect = useSyncDisconnect();
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [error, setError] = useState<unknown>(null);
  const busy = push.isPending || pull.isPending || disconnect.isPending;

  const doPush = (force: boolean) => {
    setError(null);
    // Known to overwrite: ask before even trying.
    if (!force && hubIsNewer(status) && status.hub) {
      setConfirm({ kind: 'push', hub: status.hub });
      return;
    }
    push.mutate(force, {
      onSuccess: (s) => {
        setConfirm(null);
        if (s.connected && s.synced) showToast(t('sync.pushed', { version: s.synced.version }));
      },
      onError: (err) => {
        const details = err instanceof ApiError ? err.body?.error.details : undefined;
        const head = (details as { head?: HubVersion } | undefined)?.head;
        if (reasonOf(err) === 'SYNC_BEHIND' && head) setConfirm({ kind: 'push', hub: head });
        else setError(err);
      },
    });
  };

  const doPull = (force: boolean) => {
    setError(null);
    // The phone's copy is never edited (localChanged is always false there).
    if (!force && status.localChanged) {
      setConfirm({ kind: 'pull', hub: status.hub });
      return;
    }
    // On success the page reloads (useSyncPull).
    pull.mutate(force, {
      onError: (err) => {
        if (reasonOf(err) === 'SYNC_LOCAL_CHANGES') setConfirm({ kind: 'pull', hub: status.hub });
        else setError(err);
      },
    });
  };

  const started = useRef(false);
  useEffect(() => {
    if (initialAction === null) return;
    // Once, when opened from the Push / Pull command (after the first paint).
    const timer = setTimeout(() => {
      if (started.current) return;
      started.current = true;
      if (initialAction === 'push') doPush(false);
      else doPull(false);
    });
    return () => {
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (confirm?.kind === 'disconnect') {
    return (
      <div className="sync-confirm" role="group" aria-labelledby="sync-confirm-title">
        <h3 id="sync-confirm-title">{t('sync.disconnectTitle')}</h3>
        <p>{t('sync.disconnectText')}</p>
        {disconnect.error !== null && (
          <p className="error" role="alert">
            {errorText(disconnect.error)}
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            autoFocus
            onClick={() => {
              setConfirm(null);
            }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => {
              disconnect.mutate();
            }}
          >
            {t('sync.disconnectConfirm')}
          </button>
        </div>
      </div>
    );
  }

  if (confirm) {
    return (
      <div className="sync-confirm" role="group" aria-labelledby="sync-confirm-title">
        <h3 id="sync-confirm-title">
          {confirm.kind === 'push' ? t('sync.confirmPushTitle') : t('sync.confirmPullTitle')}
        </h3>
        <p>
          {confirm.kind === 'push'
            ? t('sync.confirmPush', {
                version: confirm.hub.version,
                device: confirm.hub.deviceName,
                when: when(confirm.hub.createdAt),
              })
            : t('sync.confirmPull', { version: confirm.hub?.version ?? '?' })}
        </p>
        <div className="dialog-actions">
          <button
            type="button"
            autoFocus
            onClick={() => {
              setConfirm(null);
            }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => {
              if (confirm.kind === 'push') doPush(true);
              else doPull(true);
            }}
          >
            {confirm.kind === 'push' ? t('sync.pushAnyway') : t('sync.pullAnyway')}
          </button>
        </div>
      </div>
    );
  }

  // Only the button that fits the state is primary (none when both sides changed).
  const recommended = recommendAction(syncState(status), pullOnly);
  const pullClass = [recommended === 'pull' ? 'primary' : '', inPage ? 'server-pull' : '']
    .filter(Boolean)
    .join(' ');
  const pullButton = (
    <button
      type="button"
      className={pullClass === '' ? undefined : pullClass}
      disabled={busy}
      onClick={() => {
        doPull(false);
      }}
    >
      {pull.isPending ? t('sync.pulling') : inPage ? t('server.pullNewest') : t('sync.pull')}
    </button>
  );
  const pushButton = !pullOnly && (
    <button
      type="button"
      className={recommended === 'push' ? 'primary' : undefined}
      disabled={busy}
      onClick={() => {
        doPush(false);
      }}
    >
      {push.isPending ? t('sync.pushing') : t('sync.push')}
    </button>
  );

  return (
    <div className="sync-status">
      <dl>
        <dt>{t('sync.hub')}</dt>
        <dd>
          <code>{status.hubUrl}</code>
          <br />
          {status.problem !== null ? (
            <span className="error">{t(`error.reason.${status.problem}`)}</span>
          ) : status.hub ? (
            t('sync.hubNewest', {
              version: status.hub.version,
              device: status.hub.deviceName,
              when: when(status.hub.createdAt),
            })
          ) : (
            t('sync.hubEmpty')
          )}
        </dd>
        <dt>{t('sync.thisDevice', { name: status.deviceName })}</dt>
        <dd>
          {status.synced
            ? t('sync.synced', {
                version: status.synced.version,
                when: when(status.synced.createdAt),
              })
            : t('sync.neverSynced')}
          {!pullOnly && (
            <>
              <br />
              {status.localChanged ? t('sync.localChanged') : t('sync.localClean')}
            </>
          )}
        </dd>
      </dl>
      <p className="sync-versions">
        <span className="sync-version-chip">
          {status.synced
            ? t('sync.deviceVersion', { version: status.synced.version })
            : t('sync.deviceNoVersion')}
        </span>
        <span className="sync-versions-arrow" aria-hidden="true">
          ⇄
        </span>
        <span className="sync-version-chip">
          {status.problem !== null
            ? t('sync.serverUnknown')
            : status.hub
              ? t('sync.serverVersion', { version: status.hub.version })
              : t('sync.serverNoVersion')}
        </span>
      </p>
      {recommended === 'upToDate' && (
        <p className="sync-advice sync-advice-ok">
          <span aria-hidden="true">✓ </span>
          {t('sync.adviceUpToDate')}
        </p>
      )}
      {recommended === 'diverged' && (
        <p className="sync-advice sync-advice-warn">{t('sync.adviceDiverged')}</p>
      )}
      {recommended === 'push' && <p className="sync-advice">{t('sync.advicePush')}</p>}
      {recommended === 'pull' && <p className="sync-advice">{t('sync.advicePull')}</p>}
      {error !== null && (
        <p className="error" role="alert">
          {errorText(error)}
        </p>
      )}
      {inPage ? (
        <div className="dialog-actions">
          {pushButton}
          {pullButton}
        </div>
      ) : (
        <>
          <details className="sync-address">
            <summary>{t('sync.serverAddress')}</summary>
            <ServerForm initialUrl={status.hubUrl} deviceName={status.deviceName} connected />
          </details>
          {!pullOnly && <VersionHistory status={status} disabled={busy} />}
          <div className="dialog-actions">
            <span className="spacer" />
            <button type="button" disabled={busy} onClick={closeSyncDialog}>
              {t('sync.close')}
            </button>
            {pullButton}
            {pushButton}
          </div>
        </>
      )}
      <div className="sync-disconnect-row">
        <button
          type="button"
          className="subtle sync-disconnect"
          disabled={busy}
          onClick={() => {
            disconnect.reset();
            setConfirm({ kind: 'disconnect' });
          }}
        >
          {t('sync.disconnect')}
        </button>
      </div>
    </div>
  );
}
