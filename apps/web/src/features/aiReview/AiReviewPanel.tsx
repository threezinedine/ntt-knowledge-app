import { AI_REVIEW_MAX_ASKED, type AiReview } from '@km/core';
import { useAiReviews, useAskAiReview, useSyncStatus } from '../../api/queries';
import { useCommandHandler } from '../../commands/registry';
import { useCommandTooltip } from '../../commands/useCommandTooltip';
import { useI18n } from '../../i18n/context';
import { AiReviewItem } from './AiReviewItem';

/**
 * Side panel of a node: has the hub's AI review it on demand, and what it said
 * so far, newest first. Nothing without a hub that has an AI or old reviews.
 */
export function AiReviewPanel({ nodeId }: { nodeId: string }) {
  const { t } = useI18n();
  const list = useAiReviews(nodeId).data;
  const reviews = list?.reviews ?? [];
  const canAsk = list?.enabled === true;
  if (reviews.length === 0 && !canAsk) return null;
  return (
    <section className="panel" aria-label={t('aiReview.heading')}>
      <h3>{t('aiReview.heading')}</h3>
      {canAsk ? (
        <AskAndList nodeId={nodeId} reviews={reviews} />
      ) : (
        reviews.map((r) => <AiReviewItem key={r.id} review={r} />)
      )}
    </section>
  );
}

function AskAndList({ nodeId, reviews }: { nodeId: string; reviews: AiReview[] }) {
  const { t, errorText } = useI18n();
  const { ask, last } = useAskAiReview(nodeId);
  const asking = last?.status === 'pending';
  const status = useSyncStatus().data;
  const tip = useCommandTooltip('km.node.aiReview');
  const start = () => {
    if (!asking) ask();
  };
  useCommandHandler('km.node.aiReview', start);
  const problem = last?.data?.problem ?? null;
  const fresh = last?.data?.review?.id;

  return (
    <>
      <button type="button" {...tip} aria-disabled={asking} onClick={start}>
        {asking ? t('aiReview.asking') : t('aiReview.ask')}
      </button>
      <div role="status">
        {asking && <p className="muted">{t('aiReview.askingHint')}</p>}
        {last?.status === 'error' && <p className="error">{errorText(last.error)}</p>}
        {!asking && problem !== null && (
          <p className="error">
            {t(`aiReview.askProblem.${problem}`, { max: AI_REVIEW_MAX_ASKED })}
          </p>
        )}
      </div>
      {!asking && status?.connected === true && status.localChanged && (
        <p className="muted">{t('aiReview.unpushed')}</p>
      )}
      {reviews.map((r) => (
        <AiReviewItem key={r.id} review={r} open={r.id === fresh} />
      ))}
    </>
  );
}
