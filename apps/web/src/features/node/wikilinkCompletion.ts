import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { NodeNames } from '@km/core';

export interface WikilinkName {
  name: string;
  /** The note's other name, shown beside it. */
  other: string | null;
}

/** Every name a wikilink can use: titles, and short names with their title beside them. */
export function wikilinkNames(nodes: readonly NodeNames[]): WikilinkName[] {
  const out = new Map<string, WikilinkName>();
  const add = (name: string, other: string | null) => {
    if (!out.has(name)) out.set(name, { name, other });
  };
  // Titles first: where one is another note's short name, the link opens the title's note.
  for (const n of nodes) add(n.title, n.shortTitle);
  for (const n of nodes) if (n.shortTitle !== null) add(n.shortTitle, n.title);
  return [...out.values()];
}

/**
 * Typing `[[` suggests node names; picking one completes `[[Title]]`
 * (reusing the `]]` that bracket auto-closing may already have typed).
 * `names` is read on every completion, so it can follow the graph.
 */
export function wikilinkCompletion(names: () => readonly WikilinkName[]) {
  const source = (ctx: CompletionContext): CompletionResult | null => {
    const typed = ctx.matchBefore(/\[\[[^[\]|\n]*$/);
    if (!typed) return null;
    return {
      from: typed.from + 2,
      options: names().map(({ name, other }) => ({
        label: name,
        ...(other === null ? {} : { detail: other }),
        type: 'text',
        apply: (view: EditorView, _c: unknown, from: number, to: number) => {
          const closed = view.state.sliceDoc(to, to + 2) === ']]';
          view.dispatch({
            changes: { from, to: closed ? to + 2 : to, insert: `${name}]]` },
            selection: { anchor: from + name.length + 2 },
          });
        },
      })),
      validFor: /^[^[\]|\n]*$/,
    };
  };
  // As language data, so the editor's own autocompletion (basicSetup) uses it.
  return EditorState.languageData.of(() => [{ autocomplete: source }]);
}
