import { describe, expect, it } from 'vitest';
import { createNoteSearch } from './search.js';

const inText = (q: string, content: string, title = 'T') =>
  createNoteSearch(q).inText(title, content);
const inTitle = (q: string, title: string) => createNoteSearch(q).inTitle(title);

describe('note search', () => {
  it('ignores case and, for letters typed plain, marks', () => {
    expect(inTitle('duong', 'Con ĐƯỜNG')).toBe(true);
    expect(inTitle('ĐƯỜNG', 'con đường')).toBe(true);
    expect(inTitle('cafe', 'Café')).toBe(true);
  });

  it('keeps finding a word while it is being typed', () => {
    for (const q of ['đ', 'đu', 'đuo', 'đươ', 'đươn', 'đương', 'đường', 'viêt', 'việ']) {
      expect(inTitle(q, 'Con đường Việt'), q).toBe(true);
    }
  });

  it('finds a tone on either vowel of a pair', () => {
    expect(inTitle('hòa', 'Hoà bình')).toBe(true);
    expect(inTitle('hoà', 'Hòa bình')).toBe(true);
    expect(inTitle('hoá', 'Hòa bình')).toBe(false);
  });

  it('marks that are typed must be there', () => {
    expect(inTitle('đuong', 'con đường')).toBe(true);
    expect(inTitle('đuong', 'con dường')).toBe(false);
    expect(inTitle('má', 'ma mà mã')).toBe(false);
    expect(inText('má', 'ma mà má')?.before).toBe('ma mà ');
  });

  it('reads text typed with separate marks (NFD) the same', () => {
    expect(inTitle('đường', 'đường'.normalize('NFD'))).toBe(true);
    expect(inText('đường'.normalize('NFD'), 'một con đường dài')).toEqual({
      before: 'một con ',
      match: 'đường',
      after: ' dài',
    });
  });

  it('keeps positions right after letters whose lower case is longer', () => {
    expect(inText('rust', 'İİİ 🧠 Rust!')).toEqual({
      before: 'İİİ 🧠 ',
      match: 'Rust',
      after: '!',
    });
  });

  it('needs every word, in the title or the text, in any order', () => {
    expect(inTitle('ownership rust', 'Rust ownership')).toBe(true);
    expect(inText('rust borrow', 'You borrow a value', 'Rust')?.match).toBe('borrow');
    expect(inText('rust lifetime', 'You borrow a value', 'Rust')).toBeNull();
    // All in the title: nothing to quote.
    expect(inText('rust', 'rust', 'Rust')).toBeNull();
  });

  it('quotes the words together where they are', () => {
    expect(inText('move semantics', 'move it. Later: move semantics.')).toEqual({
      before: 'move it. Later: ',
      match: 'move semantics',
      after: '.',
    });
  });

  it('sees words together across a line break or markdown', () => {
    expect(inText('move semantics', 'Please move it.\nThen: move\n**semantics** wins')).toEqual({
      before: 'Please move it. Then: ',
      match: 'move **semantics',
      after: '** wins',
    });
    expect(inText('x = y', 'x first, then x = y')?.before).toBe('x first, then ');
    expect(inText('if (ok)', 'if not, if (ok) go')?.match).toBe('if (ok)');
  });

  it('takes pattern characters literally', () => {
    expect(inText('100%_', 'at 100%_ now')?.match).toBe('100%_');
    expect(inText('a.c', 'abc')).toBeNull();
  });

  it('quotes one line, cut between words, never through an emoji', () => {
    const long = `${'word '.repeat(50)}\n\n- **needle**\n${'tail '.repeat(50)}`;
    const found = inText('needle', long);
    expect(found?.before).toMatch(/^…word .* - \*\*$/);
    expect(found?.after).toMatch(/^\*\* tail .*tail…$/);
    const packed = inText('x', `${'🧠'.repeat(60)}yx${'🧠'.repeat(60)}`);
    // encodeURIComponent throws on half an emoji.
    expect(() => encodeURIComponent(packed?.before ?? '')).not.toThrow();
    expect(() => encodeURIComponent(packed?.after ?? '')).not.toThrow();
  });
});
