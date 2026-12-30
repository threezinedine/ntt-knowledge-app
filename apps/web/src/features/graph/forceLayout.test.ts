import { describe, expect, it } from 'vitest';
import { missedSteps, offRow, warmUp } from './forceLayout';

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

describe('warmUp', () => {
  const simulation = (steps: number) => {
    let left = steps;
    const sim = {
      done: 0,
      alpha: () => (left > 0 ? 1 : 0),
      alphaMin: () => 0.001,
      tick: (n = 1) => {
        left -= n;
        sim.done += n;
        return sim;
      },
    };
    return sim;
  };
  const run = (sim: ReturnType<typeof simulation>, clock: () => number) => {
    warmUp(sim as unknown as Parameters<typeof warmUp>[0], clock);
    return sim.done;
  };
  it('goes on until the dots rest', () => {
    expect(run(simulation(200), () => 0)).toBe(200);
  });
  it('stops when the time is up, for the rest to be drawn', () => {
    let ms = 0;
    expect(run(simulation(10_000), () => (ms += 50))).toBeLessThan(50);
  });
});
