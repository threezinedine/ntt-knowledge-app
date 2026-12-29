import type { Tag } from '@km/core';
import { describe, expect, it } from 'vitest';
import {
  blendColors,
  childShade,
  contrastRatio,
  contrastText,
  DARK_TEXT,
  hexToRgb,
  LIGHT_TEXT,
  lightnessOf,
  mixColors,
  resolveTagColors,
  rgbToHex,
} from './colors';

const tag = (id: string, parentId: string | null, color: string | null = null): Tag => ({
  id,
  name: id,
  parentId,
  color,
  createdAt: 0,
  updatedAt: 0,
});

describe('colour maths', () => {
  it('round-trips hex', () => {
    expect(rgbToHex(hexToRgb('#12ab9f'))).toBe('#12ab9f');
  });

  it('measures contrast like WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
    // A known pair: #767676 on white is just over 4.5.
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });

  it('picks dark text on light colours and white on dark ones', () => {
    for (const light of ['#ffffff', '#e0af68', '#9ece6a', '#7aa2f7', '#ffff00']) {
      expect(contrastText(light)).toBe(DARK_TEXT);
    }
    for (const dark of ['#000000', '#1f2a44', '#8b0000', '#3b2d7a']) {
      expect(contrastText(dark)).toBe(LIGHT_TEXT);
    }
  });

  it('always gives the level coin readable text (at least 4.5:1 for any colour)', () => {
    for (let i = 0; i < 4096; i += 7) {
      const hex = `#${[(i >> 8) & 15, (i >> 4) & 15, i & 15].map((n) => n.toString(16).repeat(2)).join('')}`;
      expect(contrastRatio(hex, contrastText(hex))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('mixes in linear light, by weight', () => {
    expect(mixColors([{ color: '#ff0000', weight: 1 }])).toBe('#ff0000');
    expect(mixColors([])).toBeNull();
    // Linear-light half of red + green is brighter than the sRGB average (#808000).
    const mid = hexToRgb(
      mixColors([
        { color: '#ff0000', weight: 1 },
        { color: '#00ff00', weight: 1 },
      ]) ?? '#000000',
    );
    expect(mid[0]).toBeGreaterThan(0x80);
    expect(mid[0]).toBe(mid[1]);
    // More weight pulls toward that colour.
    const red = hexToRgb(
      mixColors([
        { color: '#ff0000', weight: 3 },
        { color: '#0000ff', weight: 1 },
      ]) ?? '#000000',
    );
    expect(red[0]).toBeGreaterThan(red[2]);
  });
});

describe('resolveTagColors', () => {
  it('a tag keeps its own colour; without one it gets a shade of its parent', () => {
    const colors = resolveTagColors([
      tag('root', null, '#3366cc'),
      tag('a', 'root'),
      tag('b', 'root'),
      tag('a1', 'a'),
      tag('c', 'root', '#ff0000'),
      tag('c1', 'c'),
    ]);
    expect(colors.get('root')).toBe('#3366cc');
    const a = colors.get('a');
    const b = colors.get('b');
    expect(a).toBe(childShade('#3366cc', 0, 3));
    expect(b).toBe(childShade('#3366cc', 1, 3));
    expect(a).not.toBe(b);
    expect(colors.get('c')).toBe('#ff0000');
    expect(colors.get('c1')).toBe(childShade('#ff0000', 0, 1));
    // Its own colour counts under an uncoloured parent too.
    const plain = resolveTagColors([tag('r', null), tag('k', 'r', '#00ff00'), tag('l', 'r')]);
    expect([...plain.values()]).toEqual([null, '#00ff00', null]);
    expect(colors.get('a1')).toBe(childShade(a ?? '', 0, 1));
  });

  it('a parent is always bolder than its children: every level down is paler', () => {
    for (const root of ['#f0b0b0', '#c8c8ff', '#3366cc', '#202020', '#ff0000']) {
      const colors = resolveTagColors([tag('r', null, root), tag('c', 'r'), tag('g', 'c')]);
      const [r, c, g] = ['r', 'c', 'g'].map((id) => lightnessOf(colors.get(id) ?? '#000000'));
      expect(c, root).toBeGreaterThan(r ?? 1);
      expect(g, root).toBeGreaterThan(c ?? 1);
    }
  });

  it('a chain under a light root never repeats a colour', () => {
    for (const root of ['#f0b0b0', '#c8c8ff', '#3366cc', '#e0e0e0']) {
      const colors = resolveTagColors([
        tag('r', null, root),
        tag('c', 'r'),
        tag('g', 'c'),
        tag('gg', 'g'),
      ]);
      expect(new Set(colors.values()).size, root).toBe(4);
    }
  });

  it('siblings under a grey root still differ (by lightness)', () => {
    const colors = resolveTagColors([
      tag('r', null, '#808080'),
      tag('a', 'r'),
      tag('b', 'r'),
      tag('c', 'r'),
    ]);
    expect(new Set([colors.get('a'), colors.get('b'), colors.get('c')]).size).toBe(3);
  });

  it('an uncoloured root passes no colour down', () => {
    const colors = resolveTagColors([tag('root', null), tag('kid', 'root')]);
    expect(colors.get('root')).toBeNull();
    expect(colors.get('kid')).toBeNull();
  });

  it('a tag whose parent is gone counts as a root', () => {
    expect(resolveTagColors([tag('orphan', 'missing', '#00ff00')]).get('orphan')).toBe('#00ff00');
  });
});

describe('blendColors', () => {
  const chroma = (c: string | null) => {
    const rgb = hexToRgb(c ?? '#000000');
    return Math.max(...rgb) - Math.min(...rgb);
  };
  it('is one colour, and does not go muddy', () => {
    expect(blendColors([])).toBeNull();
    expect(blendColors(['#3366cc'])).toBe('#3366cc');
    const [r, g, b] = hexToRgb(blendColors(['#ff0000', '#0000ff']) ?? '');
    expect(r).toBeGreaterThan(200);
    expect(b).toBeGreaterThan(200);
    expect(g).toBeLessThan(20);
    // Three pale hues, as sibling tags have: still clearly a colour.
    expect(chroma(blendColors(['#99d1d1', '#9999d1', '#d199d1']))).toBeGreaterThan(40);
  });
  it('hues that cancel out leave the first one, not grey', () => {
    expect(blendColors(['#ff0000', '#00ffff'])).toBe('#ff0000');
  });
});
