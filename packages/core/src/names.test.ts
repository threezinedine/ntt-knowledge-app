import { describe, expect, it } from 'vitest';
import { displayTitle, fullName, hiddenTitle, packProps, unpackProps } from './names.js';

const isa = { title: 'Instruction Set Architecture', shortTitle: 'ISA', showShort: false };

describe('names', () => {
  it('shows one name and knows the other', () => {
    expect([displayTitle(isa), hiddenTitle(isa)]).toEqual([isa.title, 'ISA']);
    const short = { ...isa, showShort: true };
    expect([displayTitle(short), hiddenTitle(short)]).toEqual(['ISA', isa.title]);
    expect(fullName(isa)).toBe('Instruction Set Architecture (ISA)');
  });

  it('falls back to the title without a short name', () => {
    const plain = { title: 'Redis', shortTitle: null, showShort: true };
    expect([displayTitle(plain), hiddenTitle(plain), fullName(plain)]).toEqual([
      'Redis',
      null,
      'Redis',
    ]);
  });

  it("is stored in the props, apart from the user's own", () => {
    const node = { props: { a: 1 }, shortTitle: 'ISA', showShort: true };
    const stored = packProps(node);
    expect(stored).toEqual({ a: 1, 'km.shortTitle': 'ISA', 'km.showShort': true });
    expect(unpackProps(stored)).toEqual(node);
    // Nothing is added for a note without one: it is stored as it always was.
    expect(packProps({ props: { a: 1 }, shortTitle: null, showShort: false })).toEqual({ a: 1 });
    expect(unpackProps({ 'km.shortTitle': 7 }).shortTitle).toBeNull();
  });
});
