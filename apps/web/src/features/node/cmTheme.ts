import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

/**
 * The editors' look on the app's own colours (styles/tokens.css), in place
 * of CodeMirror's stock dark theme. The background stays transparent: the
 * well around the editor (`.markdown-source`, the title field) shows through.
 */
const chrome = EditorView.theme(
  {
    '&': { color: 'var(--text)', backgroundColor: 'transparent' },
    '&.cm-focused': { outline: 'none' },
    '.cm-content': { caretColor: 'var(--accent)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
      { backgroundColor: 'rgb(122 162 247 / 28%)' },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: 'var(--muted)',
      border: 'none',
      borderRight: '1px solid var(--hairline)',
    },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text)' },
    '.cm-activeLine': { backgroundColor: 'rgb(255 255 255 / 3%)' },
    '.cm-placeholder': { color: 'var(--muted)' },
    '.cm-panels': { backgroundColor: 'var(--surface-2)', color: 'var(--text)' },
    '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--hairline)' },
    '.cm-matchingBracket, .cm-nonmatchingBracket': {
      backgroundColor: 'rgb(122 162 247 / 18%)',
      outline: 'none',
    },
    '.cm-searchMatch': { backgroundColor: 'rgb(224 175 104 / 25%)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--surface-3)',
      color: 'var(--text)',
      border: '1px solid var(--hairline-strong)',
      borderRadius: 'var(--r-md)',
      boxShadow: 'var(--elev-3)',
      overflow: 'hidden',
    },
    '.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: 'rgb(122 162 247 / 25%)',
      color: 'var(--text)',
    },
  },
  { dark: true },
);

/** Markdown: quiet marks, bold headings, links and code in the accent colours. */
const highlight = HighlightStyle.define([
  // The highlighter stops at the most specific matching tag, so heading1/2
  // repeat the shared heading look rather than inheriting it from t.heading.
  { tag: t.heading, color: 'var(--text)', fontWeight: '700' },
  { tag: t.heading1, color: 'var(--text)', fontWeight: '700', fontSize: '1.2em' },
  { tag: t.heading2, color: 'var(--text)', fontWeight: '700', fontSize: '1.1em' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--accent)' },
  { tag: t.monospace, color: 'var(--ok)' },
  { tag: t.quote, color: 'var(--muted)', fontStyle: 'italic' },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: 'var(--muted)' },
  { tag: t.comment, color: 'var(--muted)' },
  { tag: t.keyword, color: 'var(--graph-accent)' },
  { tag: t.string, color: 'var(--ok)' },
  { tag: [t.number, t.bool, t.atom], color: 'var(--warn)' },
  { tag: t.invalid, color: 'var(--danger)' },
]);

/** For the `theme` prop of `@uiw/react-codemirror`. */
export const editorTheme: Extension = [chrome, syntaxHighlighting(highlight)];
