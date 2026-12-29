import {
  linkableTarget,
  linkMentions,
  NODE_CONTENT_MAX,
  renameWikilinks,
  titleKey,
  wikilinkPairs,
  type GraphNode,
  type WikilinkPair,
  type UpdateNodeInput,
  type WikilinkSyncInput,
  type WikilinkSyncResult,
} from '@km/core';
import { transaction } from '../database.js';
import type { RepoContext } from './context.js';
import { toNames, type NodeRepository } from './nodeRepository.js';
import type { SettingsRepository } from './settingsRepository.js';

export type WikilinkRepository = ReturnType<typeof createWikilinkRepository>;

/**
 * Titles nodes had before a rename not yet carried into other nodes' links:
 * node id → old title. Device-local (device_settings): it survives closing
 * the tab mid-rename, and is replayed at start-up (`syncPending`). A pull
 * replaces the data, so it clears this too.
 */
export const PENDING_RENAMES_KEY = 'wikilinkRenames';
/** The same for short names; '' when the node had none. */
export const PENDING_SHORT_RENAMES_KEY = 'wikilinkShortRenames';

/**
 * Keeps `[[wikilinks]]` (see @km/core wikilinks.ts) in step with titles. Run
 * once a node is settled: just created with its title, or left after editing
 * (not on every keystroke, so half-typed words and titles never get linked).
 *
 * 1. Renamed: `[[Old]]` in other nodes becomes `[[New]]`, unless another
 *    node has the old name (as its title or short name) or the new title (the
 *    links may mean, or would then open, that one), or the old name is still one of this node's names (a
 *    title that became the short name). The same for the short name; links to
 *    one that was removed get the title.
 * 2. New or renamed: plain mentions of its names in other nodes are linked.
 * 3. Its own content: plain mentions of other nodes' names are linked.
 *
 * Every rewrite is an ordinary content edit (updated_at, word count), so it
 * syncs like one.
 */
export function createWikilinkRepository(
  { db }: RepoContext,
  deps: { nodes: NodeRepository; settings: SettingsRepository },
) {
  const selectAll = db.prepare(
    'SELECT id, title, content, props FROM nodes WHERE deleted_at IS NULL ORDER BY id',
  );
  const rowsWithNames = () =>
    (selectAll.all() as { id: string; title: string; content: string; props: string }[]).map(
      (r) => ({ id: r.id, content: r.content, ...toNames(r) }),
    );

  type PendingKey = typeof PENDING_RENAMES_KEY | typeof PENDING_SHORT_RENAMES_KEY;
  const PENDING_KEYS: readonly PendingKey[] = [PENDING_RENAMES_KEY, PENDING_SHORT_RENAMES_KEY];

  const readPending = (key: PendingKey): Record<string, string> => {
    try {
      const raw = JSON.parse(deps.settings.get(key) ?? '{}') as unknown;
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
      return Object.fromEntries(
        Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'),
      );
    } catch {
      return {};
    }
  };
  const writePending = (key: PendingKey, pending: Record<string, string>) => {
    deps.settings.set(key, JSON.stringify(pending));
  };
  /** Keeps the first name a node had; later renames before settling don't replace it. */
  const remember = (key: PendingKey, id: string, name: string) => {
    const pending = readPending(key);
    if (!(id in pending)) writePending(key, { ...pending, [id]: name });
  };
  /** The remembered name (undefined: not renamed), forgotten from now on. */
  const take = (key: PendingKey, id: string): string | undefined => {
    const { [id]: name, ...rest } = readPending(key);
    if (name !== undefined) writePending(key, rest);
    return name;
  };

  function sync(id: string, { created }: WikilinkSyncInput): WikilinkSyncResult {
    return transaction(db, () => {
      const self = deps.nodes.getOrThrow(id);
      const oldTitle = take(PENDING_RENAMES_KEY, id);
      const oldShort = take(PENDING_SHORT_RENAMES_KEY, id);
      const previousTitle = created ? null : (oldTitle ?? self.title);
      const previousShort = created
        ? null
        : oldShort === undefined
          ? self.shortTitle
          : oldShort || null;

      const rows = rowsWithNames();
      const keysOf = (n: { title: string; shortTitle: string | null }) =>
        [n.title, n.shortTitle].filter((name) => name !== null).map(titleKey);
      const selfKeys = keysOf(self);
      const isOwn = (name: string) => selfKeys.includes(titleKey(name));
      const titleTaken = (name: string) =>
        rows.some((r) => r.id !== id && titleKey(r.title) === titleKey(name));
      const nameTaken = (name: string) =>
        rows.some((r) => r.id !== id && keysOf(r).includes(titleKey(name)));
      // Nodes with the same title (any case) aren't linked to or from this one.
      const others = rows.filter((r) => r.id !== id && titleKey(r.title) !== titleKey(self.title));
      const changedIds: string[] = [];
      const write = (nodeId: string, before: string, after: string) => {
        if (after === before || after.length > NODE_CONTENT_MAX) return;
        deps.nodes.update(nodeId, { content: after });
        changedIds.push(nodeId);
      };

      const renames: { from: string; to: string }[] = [];
      // A name with [, ] or | can't be a link's target: the old one stays
      // remembered, for the next rename.
      const rename = (key: PendingKey, from: string, to: string) => {
        if (linkableTarget(to.trim())) renames.push({ from, to });
        else remember(key, id, from);
      };
      if (
        previousTitle !== null &&
        previousTitle.trim() !== self.title.trim() &&
        // "ISA" became the short name: [[ISA]] still opens this node.
        (titleKey(previousTitle) === titleKey(self.title) || !isOwn(previousTitle)) &&
        !nameTaken(previousTitle) &&
        !titleTaken(self.title)
      ) {
        rename(PENDING_RENAMES_KEY, previousTitle, self.title);
      }
      if (previousShort !== null && !isOwn(previousShort) && !nameTaken(previousShort)) {
        // To the new short name, or the title when there is none (or it is another node's).
        const { shortTitle } = self;
        const to =
          shortTitle !== null && linkableTarget(shortTitle) && !nameTaken(shortTitle)
            ? shortTitle
            : self.title;
        if (!titleTaken(to)) rename(PENDING_SHORT_RENAMES_KEY, previousShort, to);
      }
      const titleIsNew = previousTitle === null || titleKey(previousTitle) !== titleKey(self.title);
      // Short names are matched as written, so a change of case counts.
      // Not one that is also a title: [[it]] would open that note.
      const shortIsNew =
        self.shortTitle !== null &&
        self.shortTitle !== previousShort &&
        !rows.some((r) => r.id !== id && r.title.trim() === self.shortTitle);
      for (const other of others) {
        const notTheirs = (name: string) => !keysOf(other).includes(titleKey(name));
        let content = other.content;
        for (const { from, to } of renames) content = renameWikilinks(content, from, to);
        content = linkMentions(
          content,
          titleIsNew ? [self.title].filter(notTheirs) : [],
          shortIsNew ? [self.shortTitle ?? ''].filter(notTheirs) : [],
        );
        write(other.id, other.content, content);
      }
      write(
        id,
        self.content,
        linkMentions(
          self.content,
          others.map((r) => r.title).filter((name) => !isOwn(name)),
          others.flatMap((r) => r.shortTitle ?? []).filter((name) => !isOwn(name)),
        ),
      );
      return { changedIds };
    });
  }

  return {
    sync,

    /** Every wikilink between nodes (for drawing them on the graph). */
    pairs(): WikilinkPair[] {
      return wikilinkPairs(rowsWithNames());
    },

    /**
     * PATCH /nodes/:id: the edit, and if a name changed, the one it had
     * first (until links follow, on settling), in one transaction.
     */
    updateNode(id: string, patch: UpdateNodeInput): GraphNode {
      return transaction(db, () => {
        const before = deps.nodes.getOrThrow(id);
        const node = deps.nodes.update(id, patch);
        if (node.title !== before.title) remember(PENDING_RENAMES_KEY, id, before.title);
        if (node.shortTitle !== before.shortTitle) {
          remember(PENDING_SHORT_RENAMES_KEY, id, before.shortTitle ?? '');
        }
        return node;
      });
    },

    /** Renames left over (tab closed before leaving the node): carry them out now. */
    syncPending(): WikilinkSyncResult {
      const changed = new Set<string>();
      const ids = new Set(PENDING_KEYS.flatMap((key) => Object.keys(readPending(key))));
      for (const id of ids) {
        if (deps.nodes.get(id) === undefined) {
          for (const key of PENDING_KEYS) take(key, id); // deleted since
          continue;
        }
        for (const c of sync(id, { created: false }).changedIds) changed.add(c);
      }
      return { changedIds: [...changed] };
    },

    /** After a pull: the data was replaced, so earlier renames no longer apply. */
    forgetPending(): void {
      for (const key of PENDING_KEYS) writePending(key, {});
    },
  };
}
