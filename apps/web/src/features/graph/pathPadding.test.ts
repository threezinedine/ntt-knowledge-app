import { getViewportForBounds } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { pathPadding } from './pathPadding';

/** Where a 600 × 120 path lands on a canvas of this size. */
function fit(width: number, height: number, covered = 0, narrow = width <= 512) {
  const bounds = { x: 0, y: 0, width: 600, height: 120 };
  const { x, y, zoom } = getViewportForBounds(
    bounds,
    width,
    height,
    0.1,
    1.5,
    pathPadding(width, height, { covered, narrow }),
  );
  return { left: x, top: y, right: x + 600 * zoom, bottom: y + 120 * zoom, zoom };
}

describe('pathPadding', () => {
  it('beside the box on a wide canvas, clear of the settings panel', () => {
    expect(fit(1500, 850).left).toBeGreaterThanOrEqual(450);
    expect(fit(1500, 850, 290).right).toBeLessThanOrEqual(1500 - 290);
  });

  it('below the box, taller there, on a canvas too narrow for both', () => {
    expect(fit(716, 750).top).toBeGreaterThanOrEqual(400);
    expect(fit(716, 700).top).toBeGreaterThanOrEqual(400);
  });

  it('below the box on a phone', () => {
    expect(fit(412, 735).top).toBeGreaterThanOrEqual(310);
  });

  it.each([
    [1500, 850, 0],
    [972, 685, 0],
    [716, 700, 0],
    [716, 700, 290],
    [512, 700, 0],
    [412, 735, 0],
    [360, 560, 0],
    [740, 250, 0],
  ])('on %i × %i (%i covered) the path is on the canvas and not tiny', (w, h, covered) => {
    const { left, top, right, bottom, zoom } = fit(w, h, covered);
    expect(zoom).toBeGreaterThanOrEqual(0.4);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(w);
    expect(bottom).toBeLessThanOrEqual(h);
  });
});
