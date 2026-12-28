import { Link } from 'react-router';
import { useI18n } from '../../i18n/context';
import type { MessageKey } from '../../i18n/catalog';
import { useReadOnly } from '../readOnly';

/**
 * An empty list or graph. In read-only mode (the phone app) there is nothing
 * to create, so it says so and points at the Server tab instead.
 */
export function EmptyState({ text, readOnlyText }: { text: MessageKey; readOnlyText: MessageKey }) {
  const { t } = useI18n();
  const readOnly = useReadOnly();
  if (!readOnly) return <p className="muted">{t(text)}</p>;
  return (
    <p className="muted">
      {t(readOnlyText)}{' '}
      <Link to="/server" className="empty-connect">
        {t('readOnly.connect')}
      </Link>
    </p>
  );
}
