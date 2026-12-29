import { describe, expect, it } from 'vitest';
import { edgeHighlight, NO_HIGHLIGHT, nodeHighlight, type GraphHighlight } from './highlight';

/** a – b – c is the path; d is off it, a neighbour of the hovered a. */
const path = {
  ends: new Set(['a', 'c']),
  nodeIds: new Set(['b', 'c']),
  edgeIds: new Set(['ab', 'bc']),
};
const hovering: GraphHighlight = { activeId: 'a', neighborIds: new Set(['b', 'd']) };

describe('highlight', () => {
  it('nothing hovered, no path: all plain', () => {
    expect(nodeHighlight(NO_HIGHLIGHT, 'a')).toBe('normal');
    expect(edgeHighlight(NO_HIGHLIGHT, 'ab', 'a', 'b')).toBe('normal');
  });

  it('hover lights the dot, its neighbours and its links', () => {
    expect(['a', 'd', 'c'].map((id) => nodeHighlight(hovering, id))).toEqual([
      'active',
      'neighbor',
      'dim',
    ]);
    expect(edgeHighlight(hovering, 'ad', 'a', 'd')).toBe('active');
    expect(edgeHighlight(hovering, 'bc', 'b', 'c')).toBe('dim');
  });

  it('a path wins over hover', () => {
    const h = { ...hovering, path };
    expect(['a', 'b', 'c', 'd'].map((id) => nodeHighlight(h, id))).toEqual([
      'active',
      'path',
      'active',
      'dim',
    ]);
    expect(edgeHighlight(h, 'ad', 'a', 'd')).toBe('dim');
    expect(edgeHighlight(h, 'bc', 'b', 'c')).toBe('active');
    // Another link between the same two dots isn't the one the path takes.
    expect(edgeHighlight(h, 'ab2', 'a', 'b')).toBe('dim');
  });

  it('off the path, a hovered or selected dot stays visible', () => {
    expect(nodeHighlight({ ...NO_HIGHLIGHT, activeId: 'd', path }, 'd')).toBe('path');
    expect(nodeHighlight({ ...NO_HIGHLIGHT, path }, 'd', true)).toBe('path');
    expect(nodeHighlight({ ...NO_HIGHLIGHT, path }, 'd')).toBe('dim');
  });
});
