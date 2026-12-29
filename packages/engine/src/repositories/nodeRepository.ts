import { createNoteSearch, displayTitle, hiddenTitle, packProps, unpackProps } from '@km/core';
import type {
  CreateNodeData,
  GraphNode,
  NodeListQuery,
  NodeNames,
  NodeSearchHit,
  NodeSearchQuery,
  NodeSummary,
  Position,
  UpdateNodeInput,
} from '@km/core';
import { countWords } from '@km/core';
import { transaction } from '../database.js';
import { NotFoundError } from '../errors.js';
import { nextTimestamp, parseJsonObject, sameJson, type RepoContext } from './context.js';
import { parseTagIds, tagIdsSubquery, type TagLinkRepository } from './tagLinkRepository.js';

interface NodeRow {
  id: string;
  title: string;
  content: string;
  props: string;
  pos_x: number | null;
  pos_y: number | null;
  created_at: number;
  updated_at: number;
  tag_ids: string;
}

type SummaryRow = Pick<NodeRow, 'id' | 'title' | 'props' | 'pos_x' | 'pos_y'>;

const toPosition = (row: Pick<NodeRow, 'pos_x' | 'pos_y'>): Position | null =>
  row.pos_x === null || row.pos_y === null ? null : { x: row.pos_x, y: row.pos_y };

type SearchRow = Pick<NodeRow, 'id' | 'title' | 'content' | 'props'>;

/** A row's title and short name (which is stored in its props). */
export const toNames = (row: Pick<NodeRow, 'title' | 'props'>): NodeNames => {
  const { shortTitle, showShort } = unpackProps(parseJsonObject(row.props));
  return { title: row.title, shortTitle, showShort };
};

const toSummary = (row: SummaryRow): NodeSummary => ({
  id: row.id,
  ...toNames(row),
  position: toPosition(row),
});

const toNode = (row: NodeRow): GraphNode => ({
  ...toSummary(row),
  content: row.content,
  props: unpackProps(parseJsonObject(row.props)).props,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  tagIds: parseTagIds(row.tag_ids),
});

/** Nodes joined with their (optional) canvas layout and live tag ids. */
const SELECT_NODE = `
  SELECT n.id, n.title, n.content, n.props, l.pos_x, l.pos_y, n.created_at, n.updated_at,
         ${tagIdsSubquery('nodes', 'n.id')} AS tag_ids
    FROM nodes n LEFT JOIN node_layouts l ON l.node_id = n.id`;

export type NodeRepository = ReturnType<typeof createNodeRepository>;

export function createNodeRepository({ db, now, newId }: RepoContext, links: TagLinkRepository) {
  const selectById = db.prepare(`${SELECT_NODE} WHERE n.id = ? AND n.deleted_at IS NULL`);
  const selectAllNodes = db.prepare(
    `${SELECT_NODE} WHERE n.deleted_at IS NULL ORDER BY n.title COLLATE NOCASE, n.id`,
  );
  const selectList = db.prepare(
    `${SELECT_NODE} WHERE n.deleted_at IS NULL
     ORDER BY n.updated_at DESC, n.id DESC LIMIT :limit`,
  );
  // The `type` column is a leftover: note types were removed, but it stays in every
  // snapshot (@km/core sync.ts). Only snapshots read it; an old node keeps its value.
  const insert = db.prepare(
    `INSERT INTO nodes (id, type, title, content, content_words, props, created_at, updated_at)
     VALUES (:id, 'note', :title, :content, :words, :props, :ts, :ts)`,
  );
  const updateRow = db.prepare(
    `UPDATE nodes
        SET title = :title, content = :content, props = :props, updated_at = :updated_at,
            content_words = COALESCE(:words, content_words)
      WHERE id = :id AND deleted_at IS NULL`,
  );
  const selectLayoutTs = db.prepare('SELECT updated_at FROM node_layouts WHERE node_id = ?');
  const upsertLayout = db.prepare(
    `INSERT INTO node_layouts (node_id, pos_x, pos_y, updated_at) VALUES (:id, :x, :y, :ts)
     ON CONFLICT (node_id) DO UPDATE SET pos_x = :x, pos_y = :y, updated_at = MAX(updated_at + 1, :ts)`,
  );
  const softDeleteNode = db.prepare(
    'UPDATE nodes SET deleted_at = :ts, updated_at = MAX(updated_at + 1, :ts) WHERE id = :id AND deleted_at IS NULL',
  );
  const softDeleteEdges = db.prepare(
    `UPDATE edges SET deleted_at = :ts, updated_at = MAX(updated_at + 1, :ts)
      WHERE (from_id = :id OR to_id = :id) AND deleted_at IS NULL`,
  );
  const softDeleteWhySessions = db.prepare(
    `UPDATE why_sessions SET deleted_at = :ts, updated_at = MAX(updated_at + 1, :ts)
      WHERE node_id = :id AND deleted_at IS NULL`,
  );
  // Review cards of a deleted node go with it (they'd only ride in snapshots).
  const softDeleteReviewCards = db.prepare(
    `UPDATE review_cards SET deleted_at = :ts, updated_at = MAX(updated_at + 1, :ts)
      WHERE (node_id = :id OR other_node_id = :id) AND deleted_at IS NULL`,
  );
  const selectTombstone = db.prepare('SELECT deleted_at FROM nodes WHERE id = ?');
  // Undo: what went with the node carries its tombstone time (`:was`).
  const restoreNode = db.prepare(
    'UPDATE nodes SET deleted_at = NULL, updated_at = MAX(updated_at + 1, :ts) WHERE id = :id',
  );
  const live = (column: string) =>
    `(${column} IS NULL OR ${column} IN (SELECT id FROM nodes WHERE deleted_at IS NULL))`;
  const restoreEdges = db.prepare(
    `UPDATE edges SET deleted_at = NULL, updated_at = MAX(updated_at + 1, :ts)
      WHERE (from_id = :id OR to_id = :id) AND deleted_at = :was
        AND ${live('from_id')} AND ${live('to_id')}
        AND NOT EXISTS (SELECT 1 FROM edges o
                         WHERE o.from_id = edges.from_id AND o.to_id = edges.to_id
                           AND o.name = edges.name AND o.deleted_at IS NULL)`,
  );
  // What can't come back yet, as its other end is still deleted, now waits for that
  // one: it takes that end's tombstone time. So the order of the undos doesn't matter.
  const handOverEdges = db.prepare(
    `UPDATE edges
        SET deleted_at = (SELECT n.deleted_at FROM nodes n
                           WHERE n.id = CASE WHEN from_id = :id THEN to_id ELSE from_id END),
            updated_at = MAX(updated_at + 1, :ts)
      WHERE (from_id = :id OR to_id = :id) AND deleted_at = :was
        AND NOT (${live('from_id')} AND ${live('to_id')})`,
  );
  const handOverReviewCards = db.prepare(
    `UPDATE review_cards
        SET deleted_at = (SELECT n.deleted_at FROM nodes n
                           WHERE n.id = CASE WHEN node_id = :id THEN other_node_id ELSE node_id END),
            updated_at = MAX(updated_at + 1, :ts)
      WHERE (node_id = :id OR other_node_id = :id) AND deleted_at = :was
        AND NOT (${live('node_id')} AND ${live('other_node_id')})`,
  );
  const restoreWhySessions = db.prepare(
    `UPDATE why_sessions SET deleted_at = NULL, updated_at = MAX(updated_at + 1, :ts)
      WHERE node_id = :id AND deleted_at = :was`,
  );
  const restoreReviewCards = db.prepare(
    `UPDATE review_cards SET deleted_at = NULL, updated_at = MAX(updated_at + 1, :ts)
      WHERE (node_id = :id OR other_node_id = :id) AND deleted_at = :was
        AND ${live('node_id')} AND ${live('other_node_id')}`,
  );
  const selectAllSummaries = db.prepare(
    `SELECT n.id, n.title, n.props, l.pos_x, l.pos_y
       FROM nodes n LEFT JOIN node_layouts l ON l.node_id = n.id
      WHERE n.deleted_at IS NULL ORDER BY n.id`,
  );

  const selectSearchable = db.prepare(
    `SELECT id, title, content, props FROM nodes
      WHERE deleted_at IS NULL ORDER BY updated_at DESC, id DESC`,
  );

  /** Tombstones a node and all that goes with it at `ts`; false if it isn't there. */
  function removeAt(id: string, ts: number): boolean {
    if (softDeleteNode.run({ id, ts }).changes === 0) return false;
    softDeleteEdges.run({ id, ts });
    softDeleteWhySessions.run({ id, ts });
    softDeleteReviewCards.run({ id, ts });
    links.detachAllForOwner('nodes', id, ts);
    return true;
  }

  function get(id: string): GraphNode | undefined {
    const row = selectById.get(id) as NodeRow | undefined;
    return row && toNode(row);
  }

  function getOrThrow(id: string): GraphNode {
    const node = get(id);
    if (!node) throw new NotFoundError('Node', id);
    return node;
  }

  function writeLayout(id: string, position: Position | null): void {
    const prev = selectLayoutTs.get(id) as { updated_at: number } | undefined;
    upsertLayout.run({
      id,
      x: position?.x ?? null,
      y: position?.y ?? null,
      ts: prev ? nextTimestamp(now, prev.updated_at) : now(),
    });
  }

  return {
    get,
    getOrThrow,

    exists(id: string): boolean {
      return get(id) !== undefined;
    },

    /** Most recently *edited* first (layout moves don't count). */
    list(query: NodeListQuery): GraphNode[] {
      return (selectList.all({ limit: query.limit }) as unknown as NodeRow[]).map(toNode);
    },

    /**
     * Notes with every word of `q` in a name (title or short) or the text: name
     * matches first, each group most recently edited first.
     */
    search({ q, limit }: NodeSearchQuery): NodeSearchHit[] {
      const search = createNoteSearch(q);
      const inTitle: NodeSearchHit[] = [];
      const inText: NodeSearchHit[] = [];
      const rows = selectSearchable.all() as unknown as SearchRow[];
      for (const row of rows) {
        if (inTitle.length === limit) break;
        const names = toNames(row);
        const hit = { id: row.id, ...names };
        const shown = displayTitle(names);
        const other = hiddenTitle(names) ?? '';
        if (search.inTitle(shown)) {
          inTitle.push({ ...hit, snippet: null });
          continue;
        }
        const inOther = search.inText(shown, other);
        if (inOther) inTitle.push({ ...hit, snippet: inOther });
        else if (inTitle.length + inText.length < limit) {
          const snippet = search.inText(`${shown}\n${other}`, row.content);
          if (snippet) inText.push({ ...hit, snippet });
        }
      }
      return [...inTitle, ...inText].slice(0, limit);
    },

    /** Every live node, by title (export). */
    all(): GraphNode[] {
      return (selectAllNodes.all() as unknown as NodeRow[]).map(toNode);
    },

    summaries(): NodeSummary[] {
      return (selectAllSummaries.all() as unknown as SummaryRow[]).map(toSummary);
    },

    create(data: CreateNodeData): GraphNode {
      return transaction(db, () => {
        const ts = now();
        const id = newId();
        insert.run({
          id,
          title: data.title,
          content: data.content,
          words: countWords(data.content),
          props: JSON.stringify(packProps(data)),
          ts,
        });
        if (data.position) writeLayout(id, data.position);
        links.attachAll('nodes', id, data.tagIds);
        return getOrThrow(id);
      });
    },

    /**
     * Applies only real changes: content fields bump the node's `updatedAt`,
     * `position` bumps only the layout row, and a no-op patch writes nothing.
     */
    update(id: string, patch: UpdateNodeInput): GraphNode {
      return transaction(db, () => {
        const existing = getOrThrow(id);
        const content = {
          title: patch.title ?? existing.title,
          content: patch.content ?? existing.content,
          props: patch.props ?? existing.props,
          shortTitle: patch.shortTitle === undefined ? existing.shortTitle : patch.shortTitle,
          showShort: patch.showShort ?? existing.showShort,
        };
        const props = packProps(content);
        const position = patch.position === undefined ? existing.position : patch.position;

        let updatedAt = existing.updatedAt;
        const contentChanged =
          content.title !== existing.title ||
          content.content !== existing.content ||
          !sameJson(props, packProps(existing));
        if (contentChanged) {
          updatedAt = nextTimestamp(now, existing.updatedAt);
          updateRow.run({
            id,
            title: content.title,
            content: content.content,
            props: JSON.stringify(props),
            updated_at: updatedAt,
            // Recount only when the text changed (a rename keeps the count).
            words: content.content === existing.content ? null : countWords(content.content),
          });
        }
        if (!sameJson(position, existing.position)) writeLayout(id, position);

        return {
          ...existing,
          ...content,
          props: unpackProps(props).props,
          position,
          updatedAt,
        };
      });
    },

    attachTag(id: string, tagId: string): GraphNode {
      return transaction(db, () => {
        getOrThrow(id);
        links.attach('nodes', id, tagId);
        return getOrThrow(id);
      });
    },

    detachTag(id: string, tagId: string): GraphNode {
      return transaction(db, () => {
        getOrThrow(id);
        links.detach('nodes', id, tagId);
        return getOrThrow(id);
      });
    },

    /**
     * Moves several nodes on the canvas in one transaction (a drag and the
     * dots it pushed aside). Notes deleted meanwhile are skipped: their moves
     * mean nothing, and must not keep the others from being saved.
     * Layout rows only, like a single `position` patch.
     */
    movePositions(items: readonly { id: string; position: Position }[]): void {
      transaction(db, () => {
        for (const { id, position } of items) {
          const existing = get(id);
          if (existing && !sameJson(position, existing.position)) writeLayout(id, position);
        }
      });
    },

    /**
     * Soft-deletes the node with its edges, tag links and 5 Whys sessions,
     * sharing one tombstone timestamp.
     */
    remove(id: string): void {
      transaction(db, () => {
        if (!removeAt(id, now())) throw new NotFoundError('Node', id);
      });
    },

    /** Several at once; ones already gone are skipped (that is what was asked for). */
    removeMany(ids: readonly string[]): void {
      transaction(db, () => {
        const ts = now();
        for (const id of ids) removeAt(id, ts);
      });
    },

    /**
     * Undoes deletes: each node with the edges, tag links, 5 Whys and review
     * cards that went with it. Nodes that are there are left alone.
     */
    restore(ids: readonly string[]): void {
      transaction(db, () => {
        const ts = now();
        const back = new Map<string, number>();
        // All the nodes first: a link comes back only when both its ends are there.
        for (const id of ids) {
          const row = selectTombstone.get(id) as { deleted_at: number | null } | undefined;
          if (!row) throw new NotFoundError('Node', id);
          if (row.deleted_at === null) continue;
          restoreNode.run({ id, ts });
          back.set(id, row.deleted_at);
        }
        for (const [id, was] of back) {
          handOverEdges.run({ id, was, ts });
          handOverReviewCards.run({ id, was, ts });
          restoreEdges.run({ id, was, ts });
          restoreWhySessions.run({ id, was, ts });
          restoreReviewCards.run({ id, was, ts });
          links.restoreForOwner('nodes', id, was, ts);
        }
      });
    },
  };
}
