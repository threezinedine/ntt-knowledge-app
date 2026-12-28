import { describe, expect, it } from 'vitest';
import tokensCss from '../styles/tokens.css?raw';
import { contrastRatio } from '../features/tags/colors';
import { BUTTON_GRADIENT_ENDS, PALETTE, TEXT_PAIRS } from './palette';

const AA = 4.5;

describe('the dark palette', () => {
  it.each(TEXT_PAIRS)('%s on %s reaches WCAG AA', (fg, bg) => {
    expect(contrastRatio(PALETTE[fg], PALETTE[bg])).toBeGreaterThanOrEqual(AA);
  });

  it('keeps button text readable across the whole gradient', () => {
    for (const end of [...BUTTON_GRADIENT_ENDS.accent, ...BUTTON_GRADIENT_ENDS.danger]) {
      expect(contrastRatio(PALETTE['accent-text'], end)).toBeGreaterThanOrEqual(AA);
    }
  });

  it('matches tokens.css, colour for colour', () => {
    for (const [name, value] of Object.entries(PALETTE)) {
      expect(tokensCss, `--${name}`).toMatch(new RegExp(`--${name}:\\s*${value};`, 'i'));
    }
    expect(tokensCss).toContain(
      `linear-gradient(180deg, ${BUTTON_GRADIENT_ENDS.accent[0]}, ${BUTTON_GRADIENT_ENDS.accent[1]})`,
    );
    expect(tokensCss).toContain(
      `linear-gradient(180deg, ${BUTTON_GRADIENT_ENDS.danger[0]}, ${BUTTON_GRADIENT_ENDS.danger[1]})`,
    );
  });

  it('keeps the dark values on plain :root (no theme switch)', () => {
    const rules = tokensCss.replace(/\/\*[\s\S]*?\*\//g, ''); // comments may name them
    expect(rules).not.toMatch(/data-theme/);
    expect(rules).not.toMatch(/@layer/);
  });
});
