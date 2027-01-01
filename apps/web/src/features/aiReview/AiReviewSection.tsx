import { useState } from 'react';
import { useAiReviews } from '../../api/queries';
import { useI18n } from '../../i18n/context';
import { AiReviewItem } from './AiReviewItem';
import { newestDay } from './newestDay';

/**
 * The Review tab's AI reviews: the newest day's, and the older ones on
 * demand. The hub makes them daily, or when asked on a note's page; here
 * they are only read.
 * Nothing at all without a hub that knows them.
 */
export function AiReviewSection() {
  const { t, errorText } = useI18n();
  const list = useAiReviews();
  const [showOlder, setShowOlder] = useState(false);
  if (list.isError) return <p className="error">{errorText(list.error)}</p>;
  if (!list.data) return null;
  const { enabled, hour, problem, reviews, stale } = list.data;
  const { newest, older } = newestDay(reviews);

  return (
    <section className="ai-reviews" aria-labelledby="ai-reviews-heading">
      <h3 id="ai-reviews-heading">{t('aiReview.heading')}</h3>
      {stale && <p className="muted">{t('aiReview.stale')}</p>}
      {!enabled && <p className="muted">{t('aiReview.off')}</p>}
      {enabled && problem !== null && <p className="error">{t(`aiReview.problem.${problem}`)}</p>}
      {enabled && problem === null && reviews.length === 0 && (
        <p className="muted">{t('aiReview.none', { hour })}</p>
      )}
      {newest.map((r) => (
        <AiReviewItem key={r.id} review={r} withNote />
      ))}
      {older.length > 0 && (
        <button
          type="button"
          className="subtle"
          aria-expanded={showOlder}
          onClick={() => {
            setShowOlder(!showOlder);
          }}
        >
          {showOlder ? t('aiReview.hideOlder') : t('aiReview.showOlder', { count: older.length })}
        </button>
      )}
      {showOlder && older.map((r) => <AiReviewItem key={r.id} review={r} withNote />)}
    </section>
  );
}
