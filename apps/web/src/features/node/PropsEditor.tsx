import { propsSchema, type GraphNode } from '@km/core';
import { useCallback, useState } from 'react';
import { errorMessage } from '../../api/client';
import { useUpdateNode } from '../../api/queries';
import { useAutosave } from '../../hooks/useAutosave';
import { useI18n } from '../../i18n/context';

const format = (props: GraphNode['props']) => JSON.stringify(props, null, 2);

type Props = GraphNode['props'];
type Parsed = { ok: true; props: Props } | { ok: false; detail: string | null };

function parseProps(text: string): Parsed {
  let raw: unknown;
  try {
    raw = JSON.parse(text.trim() || '{}');
  } catch (error) {
    return { ok: false, detail: errorMessage(error) };
  }
  const result = propsSchema.safeParse(raw);
  return result.success ? { ok: true, props: result.data } : { ok: false, detail: null };
}

/**
 * Raw JSON editor for node properties. Autosaved like the note's text while
 * the JSON is valid; while it isn't, it counts as unsaved (Ctrl+S says so,
 * closing the page asks), and leaving the field says what is wrong. An empty
 * field means no properties, but only once it is left: until then the user is
 * about to type or paste, and the stored ones must survive that.
 */
export function PropsEditor({ node }: { node: GraphNode }) {
  const [text, setText] = useState(() => format(node.props));
  const [left, setLeft] = useState(false);
  const { mutateAsync, isError, error } = useUpdateNode();
  const { t, errorText } = useI18n();
  const parsed = parseProps(text);
  const save = useCallback(
    (props: Props) => mutateAsync({ id: node.id, patch: { props } }),
    [mutateAsync, node.id],
  );
  const cleared = text.trim() === '';
  const autosave = useAutosave(save, { invalid: !parsed.ok || (cleared && !left) });

  return (
    <section className="panel">
      <h3>{t('props.heading')}</h3>
      <textarea
        className="props-editor"
        aria-label={t('props.label')}
        aria-invalid={left && !parsed.ok}
        spellCheck={false}
        rows={6}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setLeft(false); // half-typed JSON is no mistake yet
          const next = parseProps(e.target.value);
          if (next.ok && e.target.value.trim() !== '') autosave.update(next.props);
          else autosave.drop();
        }}
        onBlur={() => {
          setLeft(true);
          if (cleared && !left) autosave.update({});
          void autosave.flush();
        }}
      />
      {left && !parsed.ok && (
        <p className="error">
          {parsed.detail === null
            ? t('props.invalidShape')
            : t('props.invalidJson', { detail: parsed.detail })}
        </p>
      )}
      {isError && <p className="error">{errorText(error)}</p>}
    </section>
  );
}
