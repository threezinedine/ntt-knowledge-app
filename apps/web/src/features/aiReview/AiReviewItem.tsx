import type { AiReview } from '@km/core';
import { Link } from 'react-router';
import { useI18n } from '../../i18n/context';
import { WikiMarkdown } from '../node/WikiMarkdown';
import { useWhen } from '../sync/when';

/** One review, folded to its heading. `withNote`: says which note, and links to it. */
export function AiReviewItem({
  review,
  withNote = false,
  open = false,
}: {
  review: AiReview;
  withNote?: boolean;
  open?: boolean;
}) {
  const { t } = useI18n();
  const when = useWhen();
  const pick = t(`aiReview.pick.${review.pick}`);
  return (
    <details className="ai-review" open={open}>
      <summary>
        {withNote && <span className="ai-review-title">{review.nodeTitle}</span>}
        <span className="muted ai-review-meta">
          {withNote ? `${pick} · ${when(review.createdAt)}` : when(review.createdAt)}
        </span>
      </summary>
      {withNote && (
        <p>
          <Link
            to={`/nodes/${review.nodeId}`}
            aria-label={t('aiReview.openNoteFor', { name: review.nodeTitle })}
          >
            {t('aiReview.openNote')}
          </Link>
        </p>
      )}
      <div className="ai-review-text">
        <WikiMarkdown images={false}>{review.text}</WikiMarkdown>
      </div>
      <p className="muted ai-review-meta">
        {t('aiReview.source', { model: review.model, version: review.version })}
      </p>
    </details>
  );
}
