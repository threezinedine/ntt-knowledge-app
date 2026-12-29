import { answeredWhyDepths, countWords, type ExpNode, type ExpTag, type StatsNode } from '@km/core';
import { transaction } from '../database.js';
import type { RepoContext } from './context.js';
import { parseTagIds, tagIdsSubquery } from './tagLinkRepository.js';
import { storedWhysSchema } from './whyRepository.js';

/** A pair's link: since when, and when it was last changed (an end moved, renamed). */
interface LinkTimes {
  since: number;
  touched: number;
}

export type ExpRepository = ReturnType<typeof createExpRepository>;

/**
 * What EXP is computed from: live tags, live nodes' word counts and tags,
 * the answered whys of their live 5 Whys sessions, and their links.
 * Reads the cached `content_words`, never the content itself. Invariant:
 * every writer of `nodes.content` also sets `content_words` (today only
 * nodeRepository create/update do).
 */
export function createExpRepository({ db, now }: RepoContext) {
  backfillContentWords(db);
  const selectTags = db.prepare(
    'SELECT id, parent_id FROM tags WHERE deleted_at IS NULL ORDER BY id',
  );
  const selectNodes = db.prepare(
    `SELECT n.id, n.created_at, n.updated_at, COALESCE(n.content_words, 0) AS words,
            ${tagIdsSubquery('nodes', 'n.id')} AS tag_ids
       FROM nodes n WHERE n.deleted_at IS NULL`,
  );
  // Live sessions of live nodes only (a deleted node's sessions earn nothing).
  const selectWhys = db.prepare(
    `SELECT w.node_id, w.whys, w.created_at, w.updated_at
       FROM why_sessions w JOIN nodes n ON n.id = w.node_id AND n.deleted_at IS NULL
      WHERE w.deleted_at IS NULL`,
  );

  // Both ends live: after a sync a node's tombstone may arrive without its links' ones.
  const selectLinks = db.prepare(
    `SELECT e.from_id, e.to_id, MAX(e.created_at, a.created_at, b.created_at) AS since,
            MAX(e.updated_at, e.created_at) AS touched
       FROM edges e
       JOIN nodes a ON a.id = e.from_id AND a.deleted_at IS NULL
       JOIN nodes b ON b.id = e.to_id AND b.deleted_at IS NULL
      WHERE e.deleted_at IS NULL AND e.from_id <> e.to_id`,
  );

  // For the statistics: when each live note got its tags.
  const selectTagTimes = db.prepare(
    `SELECT l.node_id, l.tag_id, l.created_at, l.updated_at
       FROM node_tags l JOIN tags g ON g.id = l.tag_id AND g.deleted_at IS NULL
      WHERE l.deleted_at IS NULL`,
  );

  function whySessions() {
    const rows = selectWhys.all() as {
      node_id: string;
      whys: string;
      created_at: number;
      updated_at: number;
    }[];
    return rows.flatMap((row) => {
      // Validated on write, and the column is CHECK json_valid. A tree that doesn't
      // match the schema (written before a stricter one) earns nothing rather than
      // failing /api/exp; the whys list for that node fails loudly, which is where
      // to look if EXP seems missing.
      const parsed = storedWhysSchema.safeParse(JSON.parse(row.whys));
      return parsed.success ? [{ ...row, depths: answeredWhyDepths(parsed.data) }] : [];
    });
  }

  /** Node id → depth of every answered why in its live sessions. */
  function whyDepthsByNode(): Map<string, number[]> {
    const out = new Map<string, number[]>();
    for (const row of whySessions()) {
      const depths = out.get(row.node_id) ?? [];
      depths.push(...row.depths);
      out.set(row.node_id, depths);
    }
    return out;
  }

  /** Node id → the other live nodes it has a link with (never itself, each once), since when. */
  function linkedByNode(): Map<string, Map<string, LinkTimes>> {
    const out = new Map<string, Map<string, LinkTimes>>();
    const add = (id: string, other: string, { since, touched }: LinkTimes) => {
      let others = out.get(id);
      if (!others) {
        others = new Map<string, LinkTimes>();
        out.set(id, others);
      }
      const known = others.get(other);
      others.set(other, {
        since: Math.min(known?.since ?? Infinity, since),
        touched: Math.max(known?.touched ?? 0, touched),
      });
    };
    const rows = selectLinks.all() as ({ from_id: string; to_id: string } & LinkTimes)[];
    for (const { from_id, to_id, ...times } of rows) {
      add(from_id, to_id, times);
      add(to_id, from_id, times);
    }
    return out;
  }

  /** Every live node with its id. Both readers below use it, so /exp and /exp/nodes agree. */
  function liveNodes(): (ExpNode & { id: string })[] {
    const whyDepths = whyDepthsByNode();
    const linked = linkedByNode();
    return (selectNodes.all() as { id: string; words: number; tag_ids: unknown }[]).map((r) => ({
      id: r.id,
      words: r.words,
      tagIds: parseTagIds(r.tag_ids),
      whyDepths: whyDepths.get(r.id) ?? [],
      linked: linked.get(r.id)?.size ?? 0,
    }));
  }

  const liveTags = (): ExpTag[] =>
    (selectTags.all() as { id: string; parent_id: string | null }[]).map((r) => ({
      id: r.id,
      parentId: r.parent_id,
    }));

  return {
    /** Every live node with its id, for per-node EXP. */
    nodes: liveNodes,
    /** What the learning statistics are worked out from (see @km/core stats.ts). */
    statsInputs(): { tags: ExpTag[]; nodes: StatsNode[]; now: number } {
      const whys = new Map<string, { createdAt: number; updatedAt: number; depths: number[] }[]>();
      for (const w of whySessions()) {
        const list = whys.get(w.node_id) ?? [];
        list.push({ createdAt: w.created_at, updatedAt: w.updated_at, depths: w.depths });
        whys.set(w.node_id, list);
      }
      const tagged = new Map<string, { id: string; since: number; touchedAt: number }[]>();
      for (const l of selectTagTimes.all() as {
        node_id: string;
        tag_id: string;
        created_at: number;
        updated_at: number;
      }[]) {
        const list = tagged.get(l.node_id) ?? [];
        list.push({ id: l.tag_id, since: l.created_at, touchedAt: l.updated_at });
        tagged.set(l.node_id, list);
      }
      const linked = linkedByNode();
      const nodes = (
        selectNodes.all() as { id: string; words: number; created_at: number; updated_at: number }[]
      ).map((r) => {
        const sessions = whys.get(r.id) ?? [];
        const links = [...(linked.get(r.id)?.values() ?? [])];
        return {
          createdAt: r.created_at,
          touchedAt: Math.max(
            r.updated_at,
            ...sessions.map((w) => w.updatedAt),
            ...links.map((l) => l.touched),
          ),
          words: r.words,
          tags: tagged.get(r.id) ?? [],
          whys: sessions,
          links: links.map((l) => l.since),
        };
      });
      return { tags: liveTags(), nodes, now: now() };
    },
    inputs(): { tags: ExpTag[]; nodes: ExpNode[] } {
      const tags = liveTags();
      const nodes = liveNodes().map(({ words, tagIds, whyDepths, linked }) => ({
        words,
        tagIds,
        whyDepths,
        linked,
      }));
      return { tags, nodes };
    },
  };
}

/**
 * Counts words for rows that have none yet (added by migration 5; SQLite has
 * no Unicode word splitting, so it happens here). Derived data: updated_at is
 * left alone. A no-op once every row is counted.
 */
export function backfillContentWords(db: RepoContext['db']): number {
  // Live rows only: tombstones never count towards EXP.
  const pending = db
    .prepare('SELECT id, content FROM nodes WHERE content_words IS NULL AND deleted_at IS NULL')
    .all() as {
    id: string;
    content: string;
  }[];
  if (pending.length === 0) return 0;
  const set = db.prepare('UPDATE nodes SET content_words = ? WHERE id = ?');
  transaction(db, () => {
    for (const row of pending) set.run(countWords(row.content), row.id);
  });
  return pending.length;
}
