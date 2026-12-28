import { normalizeHubUrl, type HubVersion } from '@km/core';
import { useIsMutating } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react';
import { ApiError } from '../../api/client';
import { keys, useSyncExport } from '../../api/queries';
import { useI18n } from '../../i18n/context';
import { useWhen } from './when';

/**
 * Sends this device's copy to another hub, to move to a new server (the
 * phone's Server tab). A hub that already has other data is asked about
 * first. The link to the current hub stays: the address form changes that.
 */
export function ExportPanel() {
  const { t, errorText } = useI18n();
  const when = useWhen();
  const id = useId();
  const send = useSyncExport();
  const busy = useIsMutating({ mutationKey: keys.sync }) > 0;
  const [address, setAddress] = useState('');
  const [needsScheme, setNeedsScheme] = useState(false);
  const [confirm, setConfirm] = useState<{ hubUrl: string; head: HubVersion } | null>(null);

  // The button that sent it may be gone (the question closed): focus the outcome.
  const sent = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (send.data !== undefined) sent.current?.focus();
  }, [send.data]);

  const doSend = (hubUrl: string, over: HubVersion | null) => {
    send.mutate(
      { hubUrl, over: over && { version: over.version, hash: over.hash } },
      {
        onSuccess: () => {
          setConfirm(null);
        },
        onError: (err) => {
          const error = err instanceof ApiError ? err.body?.error : undefined;
          const head = (error?.details as { head?: HubVersion } | undefined)?.head;
          if (error?.reason !== 'SYNC_BEHIND' || !head) return;
          send.reset();
          setConfirm({ hubUrl, head });
        },
      },
    );
  };

  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    if (busy) return;
    const result = normalizeHubUrl(address);
    setNeedsScheme(!result.ok);
    if (!result.ok) {
      send.reset();
      return;
    }
    setAddress(result.url);
    doSend(result.url, null);
  };

  const error = send.error !== null && (
    <p className="error server-probe" role="alert">
      {errorText(send.error)}
    </p>
  );

  return (
    <section className="server-card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t('export.server.title')}</h2>
      {confirm ? (
        <div className="sync-confirm" role="group" aria-labelledby={`${id}-confirm`}>
          <h3 id={`${id}-confirm`}>{t('export.server.confirmTitle')}</h3>
          <p>
            <code>{confirm.hubUrl}</code>
          </p>
          <p>
            {t('export.server.confirm', {
              version: confirm.head.version,
              device: confirm.head.deviceName,
              when: when(confirm.head.createdAt),
            })}
          </p>
          {error}
          <div className="dialog-actions">
            <button
              type="button"
              autoFocus
              disabled={send.isPending}
              onClick={() => {
                send.reset();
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
                doSend(confirm.hubUrl, confirm.head);
              }}
            >
              {send.isPending ? t('export.server.sending') : t('export.server.anyway')}
            </button>
          </div>
        </div>
      ) : (
        <form className="server-form" onSubmit={submit}>
          <p className="muted small">{t('export.server.intro')}</p>
          <label htmlFor={`${id}-url`}>{t('export.server.address')}</label>
          <input
            id={`${id}-url`}
            type="text"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder={t('sync.hubUrlPlaceholder')}
            value={address}
            disabled={send.isPending}
            onChange={(e) => {
              setAddress(e.target.value);
              setNeedsScheme(false);
              send.reset();
            }}
          />
          {needsScheme && (
            <p className="error server-probe" role="alert">
              {t('sync.needsScheme')}
            </p>
          )}
          {error}
          {send.data && (
            <p ref={sent} tabIndex={-1} className="server-probe" role="status">
              {t('export.server.sent', { version: send.data.version.version })}
            </p>
          )}
          <div className="dialog-actions">
            <button type="submit" disabled={busy || address.trim() === ''}>
              {send.isPending ? t('export.server.sending') : t('export.server.send')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
