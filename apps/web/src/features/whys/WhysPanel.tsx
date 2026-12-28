import type { GraphNode } from '@km/core';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useWhySessions } from '../../api/queries';
import { useCommandHandler } from '../../commands/registry';
import { useCommandTooltip } from '../../commands/useCommandTooltip';
import { flushAllAutosaves } from '../../hooks/useAutosave';
import { useI18n } from '../../i18n/context';
import { PROMPT_LANGUAGES, type PromptLanguage } from './prompt';
import { useCopyWhysPrompt, usePromptLanguage } from './useWhysPrompt';
import { WhysDialog } from './WhysDialog';
import { wantsWhys } from './openWhys';

/**
 * Side panel of a node: how many 5 Whys sessions it has, the way in, and a
 * one-press copy of the full prompt for an AI chat (button or shortcut).
 * Editable node page only: the phone app (read-only) has no 5 Whys.
 */
export function WhysPanel({ node }: { node: GraphNode }) {
  const { t } = useI18n();
  const sessions = useWhySessions(node.id);
  const location = useLocation();
  const navigate = useNavigate();
  // Arriving from the review's "Start 5 Whys": open straight away.
  const [open, setOpenState] = useState(() => wantsWhys(location.state));
  useEffect(() => {
    // Once: a reload or Back to this page doesn't open it again.
    if (wantsWhys(location.state)) void navigate(location, { replace: true, state: null });
  }, [location, navigate]);
  // The prompt quotes the saved notes: save what is still being typed first.
  const setOpen = (value: boolean) => {
    if (value) void flushAllAutosaves();
    setOpenState(value);
  };
  const [lang, setLang] = usePromptLanguage();
  const copyPrompt = useCopyWhysPrompt(node.id);
  const tip = useCommandTooltip('km.node.whys');
  const copyTip = useCommandTooltip('km.node.whysCopyPrompt');
  useCommandHandler('km.node.whys', () => {
    setOpen(true);
  });
  useCommandHandler('km.node.whysCopyPrompt', () => {
    void copyPrompt(lang);
  });
  const count = sessions.data?.length;

  return (
    <section className="panel whys-panel" aria-label={t('whys.heading')}>
      <h3>{t('whys.heading')}</h3>
      <p className="muted">
        {count === undefined
          ? t('common.loading')
          : count === 0
            ? t('whys.none')
            : t('whys.count', { count })}
      </p>
      <div className="whys-panel-actions">
        <button
          type="button"
          {...tip}
          onClick={() => {
            setOpen(true);
          }}
        >
          {t('whys.open')}
        </button>
        <span className="whys-panel-copy">
          <button
            type="button"
            className="subtle"
            {...copyTip}
            onClick={() => {
              void copyPrompt(lang);
            }}
          >
            {t('whys.copyPrompt')}
          </button>
          <select
            aria-label={t('whys.promptLang')}
            value={lang}
            onChange={(e) => {
              setLang(e.target.value as PromptLanguage);
            }}
          >
            {PROMPT_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {l.toUpperCase()}
              </option>
            ))}
          </select>
        </span>
      </div>
      {open && (
        <WhysDialog
          node={node}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </section>
  );
}
