import { useAiReviews } from '../../api/queries';
import { useI18n } from '../../i18n/context';
import { AiReviewItem } from './AiReviewItem';

/** Side panel of a node: what the AI said about it, newest first. Nothing until it has. */
export function AiReviewPanel({ nodeId }: { nodeId: string }) {
  const { t } = useI18n();
  const reviews = useAiReviews(nodeId).data?.reviews ?? [];
  if (reviews.length === 0) return null;
  return (
    <section className="panel" aria-label={t('aiReview.heading')}>
      <h3>{t('aiReview.heading')}</h3>
      {reviews.map((r) => (
        <AiReviewItem key={r.id} review={r} />
      ))}
    </section>
  );
}
