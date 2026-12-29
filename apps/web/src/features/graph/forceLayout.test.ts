import { describe, expect, it } from 'vitest';
import { missedSteps, offRow } from './forceLayout';

describe('missedSteps', () => {
  it('is none at 60 frames a second, and what a slow frame left out', () => {
    expect(missedSteps(1000 / 60)).toBe(0);
    expect(missedSteps(8)).toBe(0);
    expect(missedSteps(100)).toBe(5);
  });
  it('has a limit (a tab that was in the background)', () => {
    expect(missedSteps(60_000)).toBe(7);
  });
});

describe('offRow', () => {
  it('takes dots out of an exact row, by about a pixel', () => {
    const dots = [0, 160, 320].map((x, i) => offRow({ x, y: 0 }, i));
    expect(new Set(dots.map((d) => d.y)).size).toBe(3);
    for (const d of dots) expect(Math.abs(d.y)).toBeLessThanOrEqual(1);
  });
});
