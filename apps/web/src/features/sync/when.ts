import { useI18n } from '../../i18n/context';

/** Formats a version's time (epoch ms) in the display language. */
export function useWhen(): (ms: number) => string {
  const { locale } = useI18n();
  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (ms) => fmt.format(ms);
}
