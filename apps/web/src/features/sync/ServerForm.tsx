import { normalizeHubUrl } from '@km/core';
import { useId, useState, type ReactNode, type SubmitEvent } from 'react';
import { useSyncConnect, useSyncProbe } from '../../api/queries';
import { useI18n } from '../../i18n/context';
import { isNativeApp } from '../readOnly';
import { crossOriginHub } from './hubAddress';
import { useWhen } from './when';

/** The address a new connection starts with: the page's own, when that is a usable hub address. */
export function defaultHubUrl(
  location: Pick<Location, 'protocol' | 'hostname' | 'origin'>,
): string {
  if (isNativeApp()) return ''; // the phone app ships its own files
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  return location.protocol === 'https:' || loopback ? location.origin : '';
}

/**
 * The hub address (and, on a computer, this device's name): Test asks the
 * address without saving anything; Connect (or Change address) links this
 * device to it. Shared by the Sync dialog and the Server page.
 */
export function ServerForm({
  initialUrl,
  deviceName,
  connected,
  focusConnect = false,
  onConnected,
  extraActions,
}: {
  /** Shown before the Connect button (the dialog's Close). */
  extraActions?: ReactNode;
  initialUrl: string;
  deviceName: string;
  /** Already linked: the button changes the address (what was synced stays). */
  connected: boolean;
  focusConnect?: boolean;
  onConnected?: () => void;
}) {
  const { t, errorText } = useI18n();
  const when = useWhen();
  const id = useId();
  const connect = useSyncConnect();
  const probe = useSyncProbe();
  const native = isNativeApp();
  const [hubUrl, setHubUrl] = useState(initialUrl);
  const [name, setName] = useState(deviceName);
  const [needsScheme, setNeedsScheme] = useState(false);

  /** The address as the hub client wants it, or null (and a hint) when it needs a scheme. */
  const normalized = (): string | null => {
    const result = normalizeHubUrl(hubUrl);
    setNeedsScheme(!result.ok);
    if (!result.ok) return null;
    if (result.url !== hubUrl) setHubUrl(result.url);
    return result.url;
  };

  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    if (connect.isPending) return;
    const url = normalized();
    if (url === null) return;
    probe.reset();
    connect.mutate({ hubUrl: url, deviceName: name }, { onSuccess: () => onConnected?.() });
  };

  const test = () => {
    const url = normalized();
    if (url === null) return;
    connect.reset();
    probe.mutate(url);
  };

  const busy = connect.isPending || probe.isPending;
  const error = connect.error ?? probe.error;
  const blocked = crossOriginHub(window.location.origin, hubUrl, native);
  return (
    <form className="server-form" onSubmit={submit}>
      <label htmlFor={`${id}-url`}>{t('sync.hubUrl')}</label>
      <div className="form-row">
        <input
          id={`${id}-url`}
          type="text"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={t('sync.hubUrlPlaceholder')}
          aria-describedby={`${id}-hint`}
          value={hubUrl}
          onChange={(e) => {
            setHubUrl(e.target.value);
            setNeedsScheme(false);
          }}
        />
        <button type="button" disabled={busy || hubUrl.trim() === ''} onClick={test}>
          {probe.isPending ? t('sync.testing') : t('sync.test')}
        </button>
      </div>
      <p id={`${id}-hint`} className="muted small">
        {t('sync.hubUrlHint')}
      </p>
      {needsScheme && (
        <p className="error server-probe" role="alert">
          {t('sync.needsScheme')}
        </p>
      )}
      {blocked === 'mixed' && (
        <p className="error server-probe" role="alert">
          {t('sync.mixedContent')}
        </p>
      )}
      {/* A note, not an alert: it shows while typing, beside any error Connect gets. */}
      {blocked === 'cross' && <p className="muted small server-probe">{t('sync.crossOrigin')}</p>}
      {probe.data && (
        <p className="server-probe" role="status">
          {probe.data.head
            ? t('sync.reachable', {
                version: probe.data.head.version,
                device: probe.data.head.deviceName,
                when: when(probe.data.head.createdAt),
              })
            : t('sync.reachableEmpty')}
        </p>
      )}
      {error && (
        <p className="error server-probe" role="alert">
          {errorText(error)}
        </p>
      )}
      {/* The phone never pushes, so its name is never shown anywhere. */}
      {!native && (
        <details>
          <summary>{t('sync.advanced')}</summary>
          <label htmlFor={`${id}-name`}>{t('sync.deviceName')}</label>
          <input
            id={`${id}-name`}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        </details>
      )}
      <div className="dialog-actions">
        {extraActions}
        <button
          type="submit"
          className="primary"
          autoFocus={focusConnect}
          disabled={busy || hubUrl.trim() === '' || name.trim() === ''}
        >
          {connect.isPending
            ? t('sync.connecting')
            : connected
              ? t('sync.changeAddress')
              : t('sync.connect')}
        </button>
      </div>
    </form>
  );
}
