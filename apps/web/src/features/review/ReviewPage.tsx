import { displayTitle, type ReviewCard, type ReviewResult } from '@km/core';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAnswerReview, useCreateEdge, useReview } from '../../api/queries';
import { useI18n } from '../../i18n/context';
import { AiReviewSection } from '../aiReview/AiReviewSection';
import { RelationDialog } from '../graph/RelationDialog';
import { useReadOnly } from '../readOnly';
import type { NodePageState } from '../whys/openWhys';

/** What a card is about, for its buttons' names ("Done: Pipelines"). */
function cardName(card: ReviewCard): string {
  return card.kind === 'dig'
    ? displayTitle(card.node)
    : `${displayTitle(card.node)} ↔ ${displayTitle(card.other)}`;
}

const cardKey = (card: ReviewCard) =>
  card.kind === 'dig' ? `dig-${card.node.id}` : `link-${card.node.id}-${card.other.id}`;

/** Today's due cards, for the activity bar's badge (0 while loading, or read-only). */
export function useReviewCount(): number {
  const readOnly = useReadOnly();
  const review = useReview(!readOnly);
  return readOnly ? 0 : (review.data?.cards.length ?? 0);
}

/**
 * Spaced repetition, on its own tab (like Tags): today's cards. A shallow
 * node asks to be dug deeper (another 5 Whys round); a pair of well-dug,
 * unlinked nodes asks whether they're related. Each card has a shortcut to
 * do just that (open the node's 5 Whys, link the pair); Done / Again stay
 * the user's own call and move the card along its schedule. Editable
 * devices only: answering writes.
 */
export function ReviewPage() {
  const review = useReview(true);
  const answer = useAnswerReview();
  const createEdge = useCreateEdge();
  const navigate = useNavigate();
  const { t, errorText } = useI18n();
  const cards = review.data?.cards ?? [];
  const more = review.data ? review.data.more.dig + review.data.more.link : 0;
  const answered = review.data ? review.data.answeredToday.dig + review.data.answeredToday.link : 0;
  const [linking, setLinking] = useState<{
    card: Extract<ReviewCard, { kind: 'link' }>;
    index: number;
  } | null>(null);

  // After an answer, focus goes to the card that took its place (or the
  // heading once none are left), so the keyboard user keeps their spot.
  const listRef = useRef<HTMLUListElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Which card's place to focus, and when the cards were last fetched before
  // the change: focus moves after the next fetch lands (even one that returns
  // equal data, which keeps the same reference) and no dialog holds focus, so
  // a pending focus never lingers until some unrelated refetch.
  const focusAfter = useRef<{ index: number; fetchedAt: number } | null>(null);
  useEffect(() => {
    const pending = focusAfter.current;
    if (pending === null || linking !== null || review.dataUpdatedAt === pending.fetchedAt) return;
    focusAfter.current = null;
    const items = listRef.current?.querySelectorAll<HTMLElement>(':scope > li');
    const next = items?.[Math.min(pending.index, items.length - 1)];
    (next ?? headingRef.current)?.focus();
  }, [review.dataUpdatedAt, linking]);
  const focusLater = (index: number | null) => {
    focusAfter.current = index === null ? null : { index, fetchedAt: review.dataUpdatedAt };
  };

  const send = (card: ReviewCard, index: number, result: ReviewResult) => {
    // Set up front: the refetched cards may render before mutate's own onSuccess runs.
    focusLater(index);
    answer.mutate(
      {
        kind: card.kind,
        nodeId: card.node.id,
        otherNodeId: card.kind === 'link' ? card.other.id : null,
        result,
      },
      {
        onError: () => {
          focusLater(null);
        },
      },
    );
  };

  const closeLinking = () => {
    setLinking(null);
    createEdge.reset();
  };

  return (
    <div className="review-page">
      <h2 ref={headingRef} tabIndex={-1}>
        {t('review.heading')}
      </h2>
      <p className="muted">{t('review.help')}</p>
      {/* Folded to a few lines: above the cards, or it would go unseen. */}
      <AiReviewSection />
      {review.data && cards.length + answered > 0 && (
        <p className="review-progress">
          {t('review.progress', { done: answered, total: answered + cards.length })}
        </p>
      )}
      {review.isError && <p className="error">{errorText(review.error)}</p>}
      {answer.isError && <p className="error">{errorText(answer.error)}</p>}
      {review.data && cards.length === 0 && (
        <p className="muted">{t(answered > 0 ? 'review.doneToday' : 'review.empty')}</p>
      )}
      <ul ref={listRef} className="review-list" aria-label={t('review.heading')}>
        {cards.map((card, index) => {
          const name = cardName(card);
          return (
            <li key={cardKey(card)} className="review-card" aria-label={name} tabIndex={-1}>
              {card.kind === 'dig' ? (
                <>
                  <span className="review-kind">{t('review.dig')}</span>
                  <Link className="review-title" to={`/nodes/${card.node.id}`}>
                    {displayTitle(card.node)}
                  </Link>
                  <span className="muted review-detail">
                    {t('review.digDetail', {
                      whys: card.node.answeredWhys,
                      depth: card.node.maxDepth,
                    })}
                  </span>
                </>
              ) : (
                <>
                  <span className="review-kind">{t('review.link')}</span>
                  <span className="review-title">
                    <Link to={`/nodes/${card.node.id}`}>{displayTitle(card.node)}</Link>
                    <span aria-hidden="true"> ↔ </span>
                    <Link to={`/nodes/${card.other.id}`}>{displayTitle(card.other)}</Link>
                  </span>
                  <span className="muted review-detail">{t('review.linkDetail')}</span>
                </>
              )}
              <span className="review-actions">
                {card.kind === 'dig' ? (
                  <button
                    type="button"
                    className="review-shortcut"
                    aria-label={t('review.startWhysFor', { name })}
                    onClick={() => {
                      const state: NodePageState = { openWhys: true };
                      void navigate(`/nodes/${card.node.id}`, { state });
                    }}
                  >
                    {t('review.startWhys')}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="review-shortcut"
                    aria-label={t('review.linkThemFor', { name })}
                    onClick={() => {
                      createEdge.reset();
                      setLinking({ card, index });
                    }}
                  >
                    {t('review.linkThem')}
                  </button>
                )}
                <button
                  type="button"
                  aria-label={t('review.doneFor', { name })}
                  disabled={answer.isPending}
                  onClick={() => {
                    send(card, index, 'done');
                  }}
                >
                  {t('review.done')}
                </button>
                <button
                  type="button"
                  className="subtle"
                  aria-label={t('review.againFor', { name })}
                  disabled={answer.isPending}
                  onClick={() => {
                    send(card, index, 'again');
                  }}
                >
                  {t('review.again')}
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      {more > 0 && <p className="muted">{t('review.more', { count: more })}</p>}
      {linking && (
        <RelationDialog
          sourceTitle={displayTitle(linking.card.node)}
          targetTitle={displayTitle(linking.card.other)}
          pending={createEdge.isPending}
          error={createEdge.isError ? errorText(createEdge.error) : null}
          onCancel={closeLinking}
          onSubmit={(relation) => {
            // The linked pair's card goes away: focus moves on as after an answer.
            focusLater(linking.index);
            createEdge.mutate(
              { fromId: linking.card.node.id, toId: linking.card.other.id, name: relation },
              {
                onSuccess: () => {
                  closeLinking();
                },
                onError: () => {
                  focusLater(null);
                },
              },
            );
          }}
        />
      )}
    </div>
  );
}
