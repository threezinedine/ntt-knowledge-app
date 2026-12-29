import { describe, expect, it } from 'vitest';
import { dotAt } from './edgeMove';

const dots = [
  { id: 'a', circle: { cx: 0, cy: 0, r: 10 } },
  { id: 'b', circle: { cx: 40, cy: 0, r: 10 } },
];

describe('dotAt', () => {
  it('finds the dot under or right beside the point, the nearest one', () => {
    expect(dotAt({ x: 5, y: 0 }, dots, 'x')).toBe('a');
    expect(dotAt({ x: 23, y: 0 }, dots, 'x')).toBe('b');
    expect(dotAt({ x: 0, y: 24 }, dots, 'x')).toBe('a');
  });
  it('is nothing in the open, nor the other end of the link', () => {
    expect(dotAt({ x: 0, y: 60 }, dots, 'x')).toBeNull();
    expect(dotAt({ x: -5, y: 0 }, dots, 'a')).toBeNull();
  });
});
