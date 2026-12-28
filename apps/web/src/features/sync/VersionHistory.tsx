import type { HubVersionInfo, SyncStatus } from '@km/core';
import { useState } from 'react';
import { ApiError } from '../../api/client';
import { useHubVersions, useSyncRestore } from '../../api/queries';
import { useI18n } from '../../i18n/context';
import { useWhen } from './when';

/** Size in KB, at least 1 (a version is never really empty). */
export const sizeKb = (bytes: number): number => Math.max(1, Math.round(bytes / 1024));

/**
 * The hub's kept versions, folded away in the Sync dialog (desktop only: the
 * phone never changes its copy). Restoring one replaces this device's data;
 * the device then reads as changed, and a push makes it the newest version.
 * This is restoring a *hub version*, not the dropped "Backup Now".
 */
export function VersionHistory({
  status,
  disabled,
}: {
  status: Extract<SyncStatus, { connected: true }>;
  disabled: boolean;
}) {
  const { t, errorText } = useI18n();
  const when = useWhen();
  const [open, setOpen] = useState(false);
  const versions = useHubVersions(open && status.problem === null);
  const restore = useSyncRestore();
  const [confirm, setConfirm] = useState<{ version: HubVersionInfo; force: boolean } | null>(null);

  const doRestore = (version: HubVersionInfo, force: boolean) => {
    // On success the page reloads (useSyncRestore).
    restore.mutate(
      { version: version.version, force },
      {
        onError: (err) => {
          // Changed while asking: say so, then restore over it if confirmed.
          if (err instanceof ApiError && err.body?.error.reason === 'SYNC_LOCAL_CHANGES') {
            restore.reset();
            setConfirm({ version, force: true });
          }
        },
      },
    );
  };

  // The highest number, whatever order the hub listed them in.
  const newest =
    versions.data === undefined
      ? undefined
      : Math.max(...versions.data.versions.map((v) => v.version));

  return (
    <details
      className="sync-history"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
      }}
    >
      <summary>{t('sync.history')}</summary>
      <p className="muted">{t('sync.historyIntro')}</p>
      {confirm ? (
        <div className="sync-confirm" role="group" aria-labelledby="sync-restore-title">
          <h3 id="sync-restore-title">
            {t('sync.restoreTitle', { version: confirm.version.version })}
          </h3>
          <p>
            {t('sync.restoreText', {
              version: confirm.version.version,
              device: confirm.version.deviceName,
              when: when(confirm.version.createdAt),
            })}
          </p>
          {confirm.force && <p className="error">{t('sync.restoreLocalChanges')}</p>}
          {restore.error !== null && (
            <p className="error" role="alert">
              {errorText(restore.error)}
            </p>
          )}
          <div className="dialog-actions">
            <button
              type="button"
              autoFocus
              disabled={restore.isPending}
              onClick={() => {
                restore.reset();
                setConfirm(null);
              }}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="danger"
              disabled={disabled || restore.isPending}
              onClick={() => {
                doRestore(confirm.version, confirm.force);
              }}
            >
              {restore.isPending ? t('sync.restoring') : t('sync.restoreConfirm')}
            </button>
          </div>
        </div>
      ) : versions.error !== null ? (
        <p className="error" role="alert">
          {errorText(versions.error)}
        </p>
      ) : versions.data === undefined ? (
        open && <p className="muted">{t('common.loading')}</p>
      ) : versions.data.versions.length === 0 ? (
        <p className="muted">{t('sync.historyEmpty')}</p>
      ) : (
        <ul className="sync-history-list">
          {versions.data.versions.map((v) => (
            <li key={v.version}>
              <span className="sync-history-row">
                {t('sync.historyRow', {
                  version: v.version,
                  device: v.deviceName,
                  when: when(v.createdAt),
                  size: t('sync.historySizeKb', { size: sizeKb(v.sizeBytes) }),
                })}
              </span>
              {v.version === newest ? (
                <span className="sync-history-newest">{t('sync.historyNewest')}</span>
              ) : (
                <button
                  type="button"
                  className="subtle"
                  disabled={disabled}
                  aria-label={t('sync.restoreAria', { version: v.version })}
                  onClick={() => {
                    restore.reset();
                    setConfirm({ version: v, force: status.localChanged });
                  }}
                >
                  {t('sync.restore')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
