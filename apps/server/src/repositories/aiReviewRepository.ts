import { AI_REVIEW_LIST_LIMIT, type AiReview, type AiReviewPick } from '@km/core';
import type { RepoContext } from '@km/engine';
import type { LastReview } from '../ai/pick.js';

interface Row {
  id: string;
  node_id: string;
  node_title: string;
  pick: string;
  text: string;
  model: string;
  version: number;
  created_at: number;
}

const toReview = (row: Row): AiReview => ({
  id: row.id,
  nodeId: row.node_id,
  nodeTitle: row.node_title,
  pick: row.pick as AiReviewPick, // CHECKed by the table
  text: row.text,
  model: row.model,
  version: row.version,
  createdAt: row.created_at,
});

export type AiReviewRepository = ReturnType<typeof createAiReviewRepository>;

/** The AI's reviews, on the hub only (see @km/core aiReview.ts). */
export function createAiReviewRepository({ db, now, newId }: RepoContext) {
  const COLUMNS = 'id, node_id, node_title, pick, text, model, version, created_at';
  const selectNewest = db.prepare(
    `SELECT ${COLUMNS} FROM ai_reviews ORDER BY created_at DESC, id DESC LIMIT ?`,
  );
  const selectForNode = db.prepare(
    `SELECT ${COLUMNS} FROM ai_reviews WHERE node_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
  );
  // SQLite: the bare columns come from the row that has the MAX.
  const selectLast = db.prepare(
    'SELECT node_id, fingerprint, MAX(created_at) AS created_at FROM ai_reviews GROUP BY node_id',
  );
  const insert = db.prepare(
    `INSERT INTO ai_reviews (${COLUMNS}, fingerprint)
     VALUES (:id, :node_id, :node_title, :pick, :text, :model, :version, :ts, :fingerprint)`,
  );
  return {
    /** Newest first; one note's when `nodeId` is given. */
    list(nodeId?: string): AiReview[] {
      const rows =
        nodeId === undefined
          ? selectNewest.all(AI_REVIEW_LIST_LIMIT)
          : selectForNode.all(nodeId, AI_REVIEW_LIST_LIMIT);
      return (rows as unknown as Row[]).map(toReview);
    },

    /** Node id → its newest review. */
    last(): Map<string, LastReview> {
      const rows = selectLast.all() as {
        node_id: string;
        fingerprint: string;
        created_at: number;
      }[];
      return new Map(
        rows.map((r) => [r.node_id, { createdAt: r.created_at, fingerprint: r.fingerprint }]),
      );
    },

    add(review: Omit<AiReview, 'id' | 'createdAt'> & { fingerprint: string }): AiReview {
      const { fingerprint, ...rest } = review;
      const added = { ...rest, id: newId(), createdAt: now() };
      insert.run({
        id: added.id,
        node_id: review.nodeId,
        node_title: review.nodeTitle,
        pick: review.pick,
        text: review.text,
        model: review.model,
        version: review.version,
        fingerprint,
        ts: added.createdAt,
      });
      return added;
    },
  };
}
