/**
 * Searching notes: every word of the query must be in the title or the text.
 * Upper and lower case don't matter. A letter typed plain also finds its
 * marked forms ("duong" finds "Đường"); marks that are typed must be there
 * ("đ" doesn't find "d", "má" doesn't find "ma" or "mà", "ê" does find "ệ").
 * SQLite's LIKE can't do this beyond ASCII.
 */

import type { NodeNames } from './names.js';

/** Where the query was found in a note's text, with some text around it. */
export interface SearchSnippet {
  before: string;
  match: string;
  after: string;
}

/** GET /api/nodes/search: a note that has every word of the query. */
export interface NodeSearchHit extends NodeNames {
  id: string;
  /**
   * null when the name shown has every word. A quote of the note's other name
   * when that one was needed, else of its text.
   */
  snippet: SearchSnippet | null;
}

const BEFORE_CHARS = 30;
const AFTER_CHARS = 90;

const NON_ASCII = /[\u0080-\uffff]/g;

interface Letter {
  /** The letter without its marks, in lower case: always one UTF-16 unit. */
  base: string;
  /** Tone marks, which are written on either vowel of a pair (hòa, hoà). */
  tones: string;
  /** Marks that make it another letter (ê, ơ, đ). */
  marks: string;
}

const TONES = /[\u0300\u0301\u0303\u0309\u0323]/;
const letters = new Map<string, Letter>();

function letterOf(ch: string): Letter {
  let letter = letters.get(ch);
  if (letter === undefined) {
    if (ch === 'đ' || ch === 'Đ') letter = { base: 'd', tones: '', marks: 'đ' };
    else {
      const [first = ch, ...rest] = ch.normalize('NFD');
      const lower = first.toLowerCase();
      letter = {
        base: lower.length === 1 ? lower : ch,
        tones: rest.filter((m) => TONES.test(m)).join(''),
        marks: rest.filter((m) => !TONES.test(m)).join(''),
      };
    }
    letters.set(ch, letter);
  }
  return letter;
}

/** One unit in, one out, so a position in the plain text is a position in the text. */
const toPlain = (text: string): string =>
  // Non-ASCII first: what is left for toLowerCase then keeps its length.
  text.replace(NON_ASCII, (ch) => letterOf(ch).base).toLowerCase();

const hasAll = (marks: string, wanted: string): boolean =>
  Array.from(wanted).every((mark) => marks.includes(mark));

interface Term {
  plain: string;
  /** The letters typed with a mark. */
  marked: { at: number; tones: string; marks: string }[];
}

function toTerm(text: string): Term {
  const marked = text
    .split('')
    .map((ch, at) => ({ at, tones: letterOf(ch).tones, marks: letterOf(ch).marks }))
    .filter(({ tones, marks }) => tones !== '' || marks !== '');
  return { plain: toPlain(text), marked };
}

/** What may stand between two words of a phrase: spaces, line breaks, markdown. */
const BETWEEN = /[^\p{L}\p{N}]/u;
const BETWEEN_MAX = 12;

/** Text prepared for finding terms in it. */
class Haystack {
  readonly text: string;
  private readonly plain: string;

  constructor(raw: string) {
    // NFC: a letter and its marks as one unit, however the text was typed.
    this.text = raw.normalize('NFC');
    this.plain = toPlain(this.text);
  }

  /** The first place `term` is at, from `from` on, or -1. */
  find(term: Term, from = 0): number {
    let at = this.plain.indexOf(term.plain, from);
    while (at !== -1 && !this.marksFit(term, at)) at = this.plain.indexOf(term.plain, at + 1);
    return at;
  }

  /** The first place all the terms follow each other. */
  findPhrase(terms: readonly Term[]): { start: number; end: number } | null {
    const [first, ...rest] = terms;
    if (first === undefined) return null;
    for (let start = this.find(first); start !== -1; start = this.find(first, start + 1)) {
      let end = start + first.plain.length;
      const all = rest.every((term) => {
        for (let next = end; next - end < BETWEEN_MAX;) {
          if (!BETWEEN.test(this.text[next] ?? 'x')) return false;
          next++;
          // Tried after each one skipped: a word may itself start with a symbol.
          if (this.plain.startsWith(term.plain, next) && this.marksFit(term, next)) {
            end = next + term.plain.length;
            return true;
          }
        }
        return false;
      });
      if (all) return { start, end };
    }
    return null;
  }

  /**
   * Is every mark typed also in the text here? The text may have more: a word
   * keeps matching while it is typed (đươ, đươn, đường). A tone may be on the
   * vowel beside, inside the term.
   */
  private marksFit(term: Term, start: number): boolean {
    return term.marked.every(({ at, tones, marks }) => {
      const here = letterOf(this.text[start + at] ?? '');
      if (!hasAll(here.marks, marks)) return false;
      if (hasAll(here.tones, tones)) return true;
      const last = term.plain.length - 1;
      return [at - 1, at + 1].some(
        (i) => i >= 0 && i <= last && hasAll(letterOf(this.text[start + i] ?? '').tones, tones),
      );
    });
  }
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ');

function snippetAt(text: string, start: number, end: number): SearchSnippet {
  const from = Math.max(0, start - BEFORE_CHARS);
  const to = Math.min(text.length, end + AFTER_CHARS);
  let before = oneLine(text.slice(from, start));
  let after = oneLine(text.slice(end, to));
  // Cut between words where there are any, and never through a surrogate pair.
  if (from > 0) before = `…${before.replace(/^\S* /, '').replace(/^[\udc00-\udfff]/, '')}`;
  if (to < text.length) after = `${after.replace(/ \S*$/, '').replace(/[\ud800-\udbff]$/, '')}…`;
  return {
    before: from > 0 ? before : before.trimStart(),
    match: oneLine(text.slice(start, end)),
    after: to < text.length ? after : after.trimEnd(),
  };
}

export interface NoteSearch {
  /** The title alone has every word. */
  inTitle: (title: string) => boolean;
  /** Every word is in the title or the text, at least one only in the text: where. */
  inText: (title: string, content: string) => SearchSnippet | null;
}

/** Prepares a query (not blank) to run over many notes. */
export function createNoteSearch(query: string): NoteSearch {
  const words = query.normalize('NFC').trim().split(/\s+/);
  const terms = words.map(toTerm);

  return {
    inTitle: (title) => {
      const hay = new Haystack(title);
      return terms.every((term) => hay.find(term) !== -1);
    },
    inText: (title, content) => {
      const titleHay = new Haystack(title);
      const missing = terms.filter((term) => titleHay.find(term) === -1);
      const [first] = missing;
      if (first === undefined) return null;
      const hay = new Haystack(content);
      if (missing.some((term) => hay.find(term) === -1)) return null;
      // Show the words together where they are; else the first one the title lacks.
      const together = hay.findPhrase(terms);
      if (together) return snippetAt(hay.text, together.start, together.end);
      const start = hay.find(first);
      return snippetAt(hay.text, start, start + first.plain.length);
    },
  };
}
