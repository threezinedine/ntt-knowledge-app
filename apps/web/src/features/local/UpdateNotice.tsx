import { useState } from 'react';
import { showToast } from '../../components/toast';
import { flushAllAutosaves } from '../../hooks/useAutosave';
import { useI18n } from '../../i18n/context';
import { memoryOnly, reloadAfterClosing } from '../../local/engine';
import { useUpdateReady } from '../../pwa';

/** A newer version of the app is on this device: this page still runs the old one. */
export function UpdateNotice() {
  const { t } = useI18n();
  const ready = useUpdateReady();
  const [later, setLater] = useState(false);
  // In memory-only mode (a private window) a reload would lose everything.
  if (!ready || later || memoryOnly()) return null;
  return (
    <div className="sync-warning" role="status">
      <p>{t('update.ready')}</p>
      <div className="dialog-actions">
        <button
          type="button"
          onClick={() => {
            setLater(true);
          }}
        >
          {t('update.later')}
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            void flushAllAutosaves().then((saved) => {
              if (saved) return reloadAfterClosing();
              showToast(t('error.reason.EDIT_NOT_SAVED'));
              return undefined;
            });
          }}
        >
          {t('update.reload')}
        </button>
      </div>
    </div>
  );
}
