/**
 * The literal colours of styles/tokens.css, for checks in code (contrast.test.ts
 * holds them to WCAG AA and to tokens.css). Change a colour in both places.
 */
export const PALETTE = {
  'app-bg-solid': '#101216',
  'surface-0': '#14161a',
  'surface-1': '#191c21',
  'surface-2': '#1f232a',
  'surface-3': '#282c35',
  'surface-inset': '#0f1114',
  'surface-hover': '#23272e',
  text: '#e3e6eb',
  muted: '#969da8',
  accent: '#7aa2f7',
  'accent-text': '#0e1116',
  danger: '#f7768e',
  ok: '#9ece6a',
  warn: '#e0af68',
  'hairline-strong': '#2e333b',
  'graph-bg': '#1e1e22',
  'graph-line': '#4a4a52',
  'graph-label': '#b9b9c0',
  'graph-accent': '#8b6cf6',
  'minimap-bg': '#1a1a1e',
} as const;

export type PaletteToken = keyof typeof PALETTE;

/** The ends of the raised buttons' gradients (--grad-accent, --grad-danger). */
export const BUTTON_GRADIENT_ENDS = {
  accent: ['#8db0f9', '#6b93ec'],
  danger: ['#f98aa0', '#e9607a'],
} as const;

/** Every surface text sits on. */
const SURFACES: readonly PaletteToken[] = [
  'surface-0',
  'surface-1',
  'surface-2',
  'surface-3',
  'surface-inset',
  'surface-hover',
];

/**
 * Text / background pairs that must reach WCAG AA (4.5:1 for body text).
 * Each is [foreground, background].
 */
export const TEXT_PAIRS: readonly (readonly [PaletteToken, PaletteToken])[] = [
  ...SURFACES.flatMap((s) =>
    (['text', 'muted', 'accent', 'danger', 'ok', 'warn'] as const).map((fg) => [fg, s] as const),
  ),
  ['accent-text', 'accent'],
  ['accent-text', 'danger'],
  ['accent-text', 'warn'],
  ['graph-label', 'graph-bg'],
  ['text', 'graph-bg'],
];
