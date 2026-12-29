import { hubIsNewer, type SyncState } from '@km/core';
import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { PULLED_NOTE_KEY, RESTORED_NOTE_KEY, useSyncPush, useSyncStatus } from '../../api/queries';
import { Keys } from '../../commands/Keys';
import { useBindings } from '../../commands/keybindingStore';
import { runCommand, useCommandHandler } from '../../commands/registry';
import { useCommandTooltip } from '../../commands/useCommandTooltip';
import { SyncIcon } from '../../components/icons';
import { showToast } from '../../components/toast';
import { useNarrowScreen } from '../../hooks/narrowScreen';
import { useI18n } from '../../i18n/context';
import { hasWritten, isReloading, memoryOnly } from '../../local/engine';
import { isNativeApp, useReadOnly } from '../readOnly';
import type { ServerPageState } from './ServerPage';
import { SyncDialog } from './SyncDialog';
import { describeSync } from './stateLabel';
import { dismissSyncWarning, openSyncDialog, useSyncUi, type SyncAction } from './syncStore';

const SHORT: Record<SyncState, string> = {
  off: '',
  offline: '',
  error: '!',
  upToDate: '✓',
  changes: '•',
  behind: '↓',
  diverged: '⚠',
};

/**
 * Opens Sync: the dialog, or in the phone app its Server tab (the phone
 * syncs there, not in a dialog over the graph).
 */
export function useOpenSync(): (action?: SyncAction | null) => void {
  const navigate = useNavigate();
  return (action = null) => {
    if (!isNativeApp()) {
      openSyncDialog(action);
      return;
    }
    const state: ServerPageState = action === null ? {} : { syncAction: action };
    void navigate('/server', { state });
  };
}

/** The title bar's sync button: where this device stands, and the way into Sync. */
export function SyncIndicator() {
  const { t } = useI18n();
  const openSync = useOpenSync();
  const status = useSyncStatus();
  // Wide screens have room for a word; the phone's title bar keeps the symbols.
  const narrow = useNarrowScreen();
  if (!status.data) return null;
  const { state, version, label } = describeSync(t, status.data);
  return (
    <button
      type="button"
      className={`sync-indicator sync-${state}${narrow ? '' : ' sync-indicator-wide'}`}
      aria-label={label}
      title={label}
      onClick={() => {
        openSync();
      }}
    >
      <SyncIcon size={14} />
      {!narrow && state !== 'off' && <span className="sync-dot" aria-hidden="true" />}
      <span className="sync-indicator-text" aria-hidden="true">
        {state === 'off'
          ? t('sync.title')
          : state === 'offline'
            ? t('sync.offline')
            : narrow
              ? `${version === null ? '' : `v${String(version)} `}${SHORT[state]}`
              : t(`sync.short.${state}`)}
      </span>
    </button>
  );
}

/**
 * Push, in the title bar with its key beside it, on every page (wide screens,
 * once a hub is connected). Stands out while there is something to push.
 */
export function PushButton() {
  const { t } = useI18n();
  const status = useSyncStatus();
  const narrow = useNarrowScreen();
  const binding = useBindings().get('km.sync.push')?.[0];
  const tip = useCommandTooltip('km.sync.push');
  if (narrow || isNativeApp() || !status.data?.connected) return null;
  return (
    <button
      type="button"
      className={`push-button${status.data.localChanged ? ' push-button-changes' : ' subtle'}`}
      aria-label={t('sync.push')}
      {...tip}
      onClick={() => {
        runCommand('km.sync.push');
      }}
    >
      {t('sync.push')}
      {binding && <Keys binding={binding} />}
    </button>
  );
}

/** Every device syncs: a browser pushes and pulls; the phone app only pulls. */
export function useCanSync(): boolean {
  const readOnly = useReadOnly();
  return !readOnly || isNativeApp();
}

/**
 * Mounted once (App): the Sync commands, the dialog, the edit warning and
 * the note after a pull's reload.
 */
export function SyncHost() {
  const { t } = useI18n();
  const canSync = useCanSync();
  const pullOnly = isNativeApp();
  const ui = useSyncUi();
  const openSync = useOpenSync();
  const status = useSyncStatus(canSync);
  const push = useSyncPush();
  /**
   * The Push command: straight to the hub, with only a note. Whatever needs an
   * answer (no hub yet, a version there this device hasn't pulled) or explaining
   * (an error) goes to the dialog, which tries the same push and asks or says why.
   */
  const pushNow = () => {
    if (push.isPending) return;
    const before = status.data;
    if (!before?.connected || hubIsNewer(before)) {
      openSync('push');
      return;
    }
    showToast(t('sync.pushing'));
    push.mutate(false, {
      onSuccess: (after) => {
        if (!after.connected || !after.synced) return;
        const { version } = after.synced;
        const same = before.synced?.version === version;
        showToast(t(same ? 'sync.state.upToDate' : 'sync.pushed', { version }));
      },
      onError: () => {
        openSync('push');
      },
    });
  };
  useCommandHandler(
    'km.sync.open',
    () => {
      openSync();
    },
    canSync,
  );
  useCommandHandler('km.sync.push', pushNow, canSync && !pullOnly);
  useCommandHandler(
    'km.sync.pull',
    () => {
      openSync('pull');
    },
    canSync,
  );

  // The phone's copy is never edited: nothing of its own to lose.
  const unpushed = !pullOnly && status.data?.connected === true && status.data.localChanged;
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      // A pull or restore reloads on purpose, its copy already replaced.
      if (isReloading()) return;
      // In memory-only mode (a private window) everything is lost on close.
      if (unpushed || (memoryOnly() && hasWritten())) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [unpushed]);

  useEffect(() => {
    let version: string | null = null;
    let restored: string | null = null;
    try {
      version = sessionStorage.getItem(PULLED_NOTE_KEY);
      sessionStorage.removeItem(PULLED_NOTE_KEY);
      restored = sessionStorage.getItem(RESTORED_NOTE_KEY);
      sessionStorage.removeItem(RESTORED_NOTE_KEY);
    } catch {
      // No note.
    }
    if (version !== null) showToast(t('sync.pulled', { version }));
    if (restored !== null) showToast(t('sync.restored', { version: restored }));
  }, [t]);

  if (!canSync) return null;
  return (
    <>
      {ui.dialog && <SyncDialog action={ui.dialog.action} pullOnly={pullOnly} />}
      {ui.warning !== null && (
        <div className="sync-warning" role="alert">
          <p>{t('sync.warning', { version: ui.warning })}</p>
          <div className="dialog-actions">
            <button type="button" onClick={dismissSyncWarning}>
              {t('sync.warningKeep')}
            </button>
            <button
              type="button"
              onClick={() => {
                openSync();
              }}
            >
              {t('sync.warningOpen')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
