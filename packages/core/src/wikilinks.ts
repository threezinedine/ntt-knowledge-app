import { z } from 'zod';
import { displayTitle, type NodeNames } from './names.js';

/**
 * Wikilinks: `[[Title]]` or `[[Title|shown text]]` in a node's markdown links
 * to the node with that title. They are only links in the text: no edge is
 * made. A title that matches no node stays plain text.
 *
 * Mentions are linked automatically (the user's design): plain text equal to
 * another node's title (any case) becomes `[[Title]]`, or `[[Title|text]]`
 * when the case differs, so the text reads the same. Renaming a node rewrites
 * `[[Old]]` to `[[New]]` everywhere. Code, existing links and URLs are left
 * alone.
 *
 * A note's short name (names.ts) works like its title: `[[ISA]]` and
 * `[[Instruction Set Architecture]]` are the same link, shown with the name the
 * note shows. Where one note's title is another's short name, the title wins,
 * unless only the short name is written exactly so ("CAN", with a note "can").
 */

/** `[[target]]` or `[[target|label]]`, on one line, no brackets inside. */
const WIKILINK = /\[\[([^[\]|\n]+?)(?:\|([^[\]\n]+?))?\]\]/g;

/** Titles this short are never linked automatically ("Go", "AI" would be everywhere). */
export const MIN_AUTOLINK_TITLE = 3;

export interface Wikilink {
  start: number;
  end: number;
  target: string;
  label: string | null;
}

export function parseWikilinks(text: string): Wikilink[] {
  const out: Wikilink[] = [];
  for (const m of text.matchAll(WIKILINK)) {
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      target: (m[1] ?? '').trim(),
      label: m[2]?.trim() ?? null,
    });
  }
  return out;
}

/** Case-insensitive key for matching a link target to a title (runs of spaces count as one). */
export const titleKey = (title: string): string => oneSpaced(title).toLowerCase();

const oneSpaced = (title: string): string => title.trim().replace(/\s+/g, ' ');

interface TitledNode {
  id: string;
  title: string;
  shortTitle: string | null;
}

/**
 * Resolves link targets to node ids: a title written exactly first, then a
 * short name written exactly, then either in any case. Several nodes with that
 * name: the oldest (UUIDv7 ids sort by creation time).
 */
export function createWikilinkResolver(nodes: readonly TitledNode[]) {
  const sorted = [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const lookup = (nameOf: (n: TitledNode) => string | null) => {
    const exact = new Map<string, string>();
    const loose = new Map<string, string>();
    for (const n of sorted) {
      const name = nameOf(n)?.trim();
      if (name === undefined) continue;
      if (!exact.has(name)) exact.set(name, n.id);
      const key = titleKey(name);
      if (!loose.has(key)) loose.set(key, n.id);
    }
    return { exact, loose };
  };
  const byTitle = lookup((n) => n.title);
  const byShort = lookup((n) => n.shortTitle);
  return (target: string): string | null => {
    const [name, key] = [target.trim(), titleKey(target)];
    return (
      byTitle.exact.get(name) ??
      byShort.exact.get(name) ??
      byTitle.loose.get(key) ??
      byShort.loose.get(key) ??
      null
    );
  };
}

/**
 * The words a wikilink shows: the name its note shows, whichever one was
 * written. Words of its own (`[[ISA|the instruction set]]`) stay, and so does
 * the shown name in another case (`[[Redis|redis]]`).
 */
export function wikilinkText(link: Pick<Wikilink, 'target' | 'label'>, node: NodeNames): string {
  const written = link.label ?? link.target;
  const shown = displayTitle(node);
  // Without a second name the link reads as it was written.
  if (node.shortTitle === null || titleKey(written) === titleKey(shown)) return written;
  const isName = [node.title, node.shortTitle].some((n) => titleKey(n) === titleKey(written));
  return isName ? shown : written;
}

/**
 * Ranges of `text` no rewrite may touch. Erring on the side of too much: a
 * missed link costs nothing, a rewrite inside code or a URL breaks it.
 */
const PROTECTED: readonly RegExp[] = [
  // Fenced code: ``` or ~~~ up to the same fence (or the end).
  /^[ \t]*(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm,
  /^(?: {4}|\t).*$/gm, // indented code (and anything indented that far)
  /(?<!`)(`+)(?![`\n])[\s\S]*?(?<!`)\1(?!`)/g, // inline code: up to a run of as many backticks
  WIKILINK,
  /^ {0,3}\[[^\]\n]+\]:.*$/gm, // [ref]: url definitions
  /<!--[\s\S]*?(?:-->|$(?![\s\S]))/g, // HTML comments
  // The next and the e-mail one start only where a run of their characters does:
  // from every character of a long one (a hex dump) the time would be quadratic.
  /(?<![a-z0-9+.-])[a-z0-9+.-]+:\/\/[^\s<>]+/gi, // bare URLs (parentheses included)
  /\bwww\.[^\s<>]+/gi, // www. autolinks
  /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, // e-mail addresses
];

/** The same, for patterns with brackets: matched on `closable` text. */
const PROTECTED_BRACKETS: readonly RegExp[] = [
  /!?\[[^\]\n]*\](?:\([^)\n]*\)|\[[^\]\n]*\])?/g, // [text](url), [text][ref], [ref], ![alt](src)
  /<\/?[a-z][^>\n]*>/gi, // HTML tags and <https://...> autolinks
];

/**
 * `text` without the opening brackets nothing on their line closes (same
 * length). They match nothing, but each would be searched to the line's end:
 * a long run of them takes quadratic time.
 */
function closable(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      let out = line;
      for (const [open, close] of ['[]', '()', '<>'] as unknown as [string, string][]) {
        const at = out.lastIndexOf(close) + 1;
        const tail = out.slice(at);
        if (tail.includes(open)) out = out.slice(0, at) + tail.replaceAll(open, ' ');
      }
      return out;
    })
    .join('\n');
}

/** `text` with every protected character replaced by NUL: same length, nothing to match there. */
function maskProtected(text: string): string {
  const chars = text.split('');
  const mask = (source: string, patterns: readonly RegExp[]) => {
    for (const re of patterns) {
      for (const m of source.matchAll(re)) chars.fill('\0', m.index, m.index + m[0].length);
    }
  };
  mask(text, PROTECTED);
  mask(closable(text), PROTECTED_BRACKETS);
  return chars.join('');
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Can this title be put inside `[[...]]` and found in text? */
const linkableTitle = (title: string) =>
  title.trim().length >= MIN_AUTOLINK_TITLE && !/[[\]|\n]/.test(title);

/** Part of a word: letters (with their combining accents), digits, `_`. */
const WORD = String.raw`[\p{L}\p{M}\p{N}_]`;

/**
 * Turns plain mentions of `titles` in `text` into wikilinks. Whole words only
 * (`redis-cli`, `redis.conf` and `Redistribute` aren't mentions of Redis), any
 * case, the longest title first where two overlap, never across a line break.
 * Idempotent: running it again changes nothing.
 *
 * `shortTitles` only match as they are written: "CAN" is a bus, "can" a word.
 */
export function linkMentions(
  text: string,
  titles: readonly string[],
  shortTitles: readonly string[] = [],
): string {
  const byKey = new Map<string, string>();
  for (const t of titles) {
    const title = t.trim();
    if (!linkableTitle(title)) continue;
    const key = titleKey(title);
    if (!byKey.has(key) || title === byKey.get(key)) byKey.set(key, title);
  }
  const shorts = new Map<string, string>();
  for (const t of shortTitles) {
    const short = t.trim();
    if (linkableTitle(short)) shorts.set(oneSpaced(short), short);
  }
  if (byKey.size + shorts.size === 0) return text;
  const names = [...new Set([...byKey.values(), ...shorts.values()])].sort(
    (a, b) => b.length - a.length,
  );
  const nameOf = (found: string) => shorts.get(oneSpaced(found)) ?? byKey.get(titleKey(found));
  const matcher = (list: readonly string[], flags: string) =>
    new RegExp(
      `(?<!${WORD}|${WORD}[-.])(?:${list
        .map((t) => escapeRegExp(t).replace(/\s+/g, String.raw`[ \t]+`))
        .join('|')})(?!${WORD}|[-.]${WORD})`,
      flags,
    );
  const re = matcher(names, 'giu');
  const masked = maskProtected(text);

  // A short name in another case ("can") is no mention, but a shorter name may
  // start at the same place: the names it begins with, prepared once per name.
  const shorterNames = new Map<string, RegExp[]>();
  const shorterAt = (start: number, found: string): string | null => {
    const key = titleKey(found);
    let list = shorterNames.get(key);
    if (list === undefined) {
      list = names
        .filter((n) => titleKey(n).length < key.length && key.startsWith(titleKey(n)))
        .map((n) => matcher([n], 'iuy'));
      shorterNames.set(key, list);
    }
    for (const one of list) {
      one.lastIndex = start;
      const hit = one.exec(masked)?.[0];
      if (hit !== undefined && nameOf(hit) !== undefined) return hit;
    }
    return null;
  };

  let out = '';
  let last = 0;
  // Start of the line a match is on, found walking forward (linear overall).
  let lineStart = 0;
  let nextBreak = text.indexOf('\n'); // -1: none left
  for (let m = re.exec(masked); m !== null; m = re.exec(masked)) {
    const start = m.index;
    const found = nameOf(m[0]) === undefined ? shorterAt(start, m[0]) : m[0];
    const name = found === null ? undefined : nameOf(found);
    if (found === null || name === undefined) {
      re.lastIndex = start + 1; // another name may start inside this one
      continue;
    }
    const end = start + found.length;
    re.lastIndex = end;
    while (nextBreak !== -1 && nextBreak < start) {
      lineStart = nextBreak + 1;
      nextBreak = text.indexOf('\n', lineStart);
    }
    // A `|` splits table cells (with or without a leading pipe), so on a line
    // with one outside code and links, only links without a label go there.
    const lineEnd = nextBreak === -1 ? text.length : nextBreak;
    if (found !== name && masked.slice(lineStart, lineEnd).includes('|')) continue;
    out += text.slice(last, start) + (found === name ? `[[${name}]]` : `[[${name}|${found}]]`);
    last = end;
  }
  return last === 0 ? text : out + text.slice(last);
}

/**
 * The wikilinks that are links (what the preview renders): not those inside
 * code, URLs and the like.
 */
export function liveWikilinks(text: string): Wikilink[] {
  if (!text.includes('[[')) return [];
  // Protected minus the wikilinks themselves: what is left is code, URLs and the like.
  const masked = maskProtected(text.replace(WIKILINK, (m) => '\u0001'.repeat(m.length)));
  return parseWikilinks(text).filter((link) => masked[link.start] !== '\0');
}

/**
 * `[[Old]]` / `[[Old|label]]` (any case) become `[[New]]` / `[[New|label]]`.
 * Links inside code are left alone, like everything else there.
 */
export function renameWikilinks(text: string, oldTitle: string, newTitle: string): string {
  const oldKey = titleKey(oldTitle);
  const target = newTitle.trim();
  if (oldKey === '' || !linkableTarget(target)) return text;
  let out = '';
  let last = 0;
  for (const link of liveWikilinks(text)) {
    if (titleKey(link.target) !== oldKey) continue;
    const label = link.label === null ? '' : `|${link.label}`;
    out += `${text.slice(last, link.start)}[[${target}${label}]]`;
    last = link.end;
  }
  return last === 0 ? text : out + text.slice(last);
}

/** Can this name be the target of a `[[...]]`? */
export const linkableTarget = (title: string) => title !== '' && !/[[\]|\n]/.test(title);

/**
 * POST /api/nodes/:id/wikilinks: link this node in once it is settled.
 * `created`: it was just made with this title (its mentions elsewhere get
 * linked). Otherwise the engine knows whether it was renamed since.
 */
export const wikilinkSyncInputSchema = z.strictObject({
  created: z.boolean(),
});
export type WikilinkSyncInput = z.output<typeof wikilinkSyncInputSchema>;

/** What changed: the nodes whose content was rewritten. */
export interface WikilinkSyncResult {
  changedIds: string[];
}

/** GET /api/wikilinks: node `fromId`'s content has a wikilink to `toId` (once per pair). */
export interface WikilinkPair {
  fromId: string;
  toId: string;
}

/**
 * Every wikilink between two different nodes, resolved like the preview
 * does. One per (from, to), in a stable order.
 */
export function wikilinkPairs(
  nodes: readonly (TitledNode & { content: string })[],
): WikilinkPair[] {
  const resolve = createWikilinkResolver(nodes);
  const seen = new Set<string>();
  const out: WikilinkPair[] = [];
  for (const node of [...nodes].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    for (const link of liveWikilinks(node.content)) {
      const toId = resolve(link.target);
      if (toId === null || toId === node.id) continue;
      const key = `${node.id}|${toId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ fromId: node.id, toId });
    }
  }
  return out;
}
