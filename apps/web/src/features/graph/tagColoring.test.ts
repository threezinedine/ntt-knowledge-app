import type { Edge } from '@km/core';
import { describe, expect, it } from 'vitest';
import { hexToRgb } from '../tags/colors';
import { slices, tagColoring } from './tagColoring';

const edge = (fromId: string, toId: string): Edge => ({
  id: `${fromId}-${toId}`,
  fromId,
  toId,
  name: 'rel',
  props: {},
  createdAt: 0,
  updatedAt: 0,
});
const RED = '#ff0000';
const BLUE = '#0000ff';
/** How colourful: max − min channel. */
const chroma = (color = '#808080') => {
  const rgb = hexToRgb(color);
  return Math.max(...rgb) - Math.min(...rgb);
};

describe('tagColoring', () => {
  it("every tagged dot shows its own tags' colours, whatever it is linked to", () => {
    const colors = tagColoring({
      nodeIds: ['a', 'b', 'c'],
      edges: [edge('a', 'b'), edge('b', 'c')],
      tagColors: new Map([
        ['a', [RED]],
        ['b', [RED, BLUE, RED]], // a colour twice is one slice
        ['c', [BLUE]],
      ]),
      fade: 0.5,
      reach: 3,
    });
    expect(Object.fromEntries(colors)).toEqual({ a: [RED], b: [RED, BLUE], c: [BLUE] });
  });

  it('untagged dots take a paler colour along links, both directions, up to the reach', () => {
    // x → tagged → b → c → d → e (reach 3 stops before e)
    const colors = tagColoring({
      nodeIds: ['tagged', 'x', 'b', 'c', 'd', 'e', 'alone'],
      edges: [
        edge('x', 'tagged'),
        edge('tagged', 'b'),
        edge('b', 'c'),
        edge('c', 'd'),
        edge('d', 'e'),
      ],
      tagColors: new Map([['tagged', [RED]]]),
      fade: 0.5,
      reach: 3,
    });
    const at = (id: string) => chroma(colors.get(id)?.[0]);
    expect(at('tagged')).toBeGreaterThan(at('b'));
    expect(at('b')).toBeGreaterThan(at('c'));
    expect(at('c')).toBeGreaterThan(at('d'));
    expect(colors.get('x')).toEqual(colors.get('b'));
    expect(colors.has('e')).toBe(false);
    expect(colors.has('alone')).toBe(false);
  });

  it('between two colours the nearer one counts more', () => {
    const colors = tagColoring({
      nodeIds: ['red', 'x', 'y', 'blue'],
      edges: [edge('red', 'x'), edge('x', 'y'), edge('y', 'blue')],
      tagColors: new Map([
        ['red', [RED]],
        ['blue', [BLUE]],
      ]),
      fade: 0.6,
      reach: 3,
    });
    const [xr, , xb] = hexToRgb(colors.get('x')?.[0] ?? '');
    const [yr, , yb] = hexToRgb(colors.get('y')?.[0] ?? '');
    expect(xr).toBeGreaterThan(xb);
    expect(yb).toBeGreaterThan(yr);
  });
});

describe('slices', () => {
  it('splits a dot evenly; one colour needs none', () => {
    expect(slices([RED])).toBeNull();
    expect(slices([RED, BLUE])).toBe('conic-gradient(#ff0000 0deg 180deg, #0000ff 180deg 360deg)');
  });
});
