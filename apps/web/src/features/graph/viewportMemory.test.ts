import { describe, expect, it } from 'vitest';
import { parseViewport } from './viewportMemory';

describe('parseViewport', () => {
  it('reads a stored viewport', () => {
    expect(parseViewport('{"x":10,"y":-20,"zoom":1.5}')).toEqual({ x: 10, y: -20, zoom: 1.5 });
  });

  it('clamps the zoom', () => {
    expect(parseViewport('{"x":0,"y":0,"zoom":99}')?.zoom).toBe(4);
    expect(parseViewport('{"x":0,"y":0,"zoom":0.001}')?.zoom).toBe(0.05);
  });

  it('ignores anything unusable', () => {
    for (const raw of [
      null,
      '',
      'not json',
      'null',
      '[]',
      '{"x":0,"y":0}',
      '{"x":"0","y":0,"zoom":1}',
      '{"x":0,"y":0,"zoom":0}',
      '{"x":0,"y":0,"zoom":-1}',
    ]) {
      expect(parseViewport(raw)).toBeNull();
    }
  });
});
