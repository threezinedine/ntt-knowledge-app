import { displayTitle, NODE_LIST_LIMIT as LIST_LIMIT } from '@km/core';
import { useState } from 'react';
import { NavLink, useNavigate } from 'react-router';
import { useCreateNode, useGraph, useNodeList } from '../api/queries';
import { runCommand, useCommandHandler } from '../commands/registry';
import { showToast } from './toast';
import { useCommandTooltip } from '../commands/useCommandTooltip';
import { FieldLevels } from '../features/exp/FieldLevels';
import { useNodeContextMenu } from '../features/node/NodeContextMenu';
import { NEW_NODE_STATE } from '../features/node/navState';
import { useDebounced } from '../hooks/useDebounced';
import { useI18n } from '../i18n/context';
import { useReadOnly } from '../features/readOnly';
import { EmptyState } from '../features/sync/EmptyState';

const SEARCH_PAUSE_MS = 120;

/** The search box's id, for the "Search Nodes" command. */
export const SIDEBAR_SEARCH_ID = 'km-node-search';

/**
 * The desktop sidebar: the node list on top, the fields below. On a phone
 * (narrow screen) there is no sidebar: each part is a tab of its own
 * (`/nodes`, `/fields`).
 */
export function Sidebar({ hidden = false }: { hidden?: boolean }) {
  return (
    <aside className="sidebar" hidden={hidden}>
      <NodeListPane />
      <FieldLevels />
    </aside>
  );
}

/**
 * "New Node" (Alt+N, and the list's + New): always available, wherever the
 * node list is (on a phone it is a tab of its own). Mounted once, by App.
 */
export function NewNodeCommand() {
  const createNode = useCreateNode();
  const navigate = useNavigate();
  const { t, errorText } = useI18n();
  const readOnly = useReadOnly();
  useCommandHandler(
    'km.node.new',
    () => {
      if (createNode.isPending) return;
      createNode.mutate(
        { title: t('sidebar.untitled') },
        {
          onSuccess: (node) => void navigate(`/nodes/${node.id}`, { state: NEW_NODE_STATE }),
          onError: (error) => {
            showToast(errorText(error));
          },
        },
      );
    },
    !readOnly,
  );
  return null;
}

/** Search, New, and the node list (with its context menu and commands). */
export function NodeListPane() {
  const [search, setSearch] = useState('');
  // A search reads every note: not once per letter of a word typed fast.
  const query = useDebounced(search.trim(), SEARCH_PAUSE_MS);
  const nodes = useNodeList(query);
  const total = useGraph().data?.nodes.length ?? 0;
  const shown = nodes.data?.length ?? 0;
  const { t, errorText } = useI18n();
  const newTip = useCommandTooltip('km.node.new');
  const nodeMenu = useNodeContextMenu();
  const searchTip = useCommandTooltip('km.sidebar.focusSearch');
  const readOnly = useReadOnly();

  return (
    <>
      <div className="sidebar-actions">
        <input
          type="search"
          id={SIDEBAR_SEARCH_ID}
          placeholder={t('sidebar.searchPlaceholder')}
          aria-label={t('sidebar.searchLabel')}
          {...searchTip}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
        />
        {!readOnly && (
          <button
            type="button"
            onClick={() => {
              runCommand('km.node.new');
            }}
            {...newTip}
          >
            {t('sidebar.new')}
          </button>
        )}
      </div>

      <nav aria-label={t('sidebar.listLabel')} className="node-list">
        {/* An empty list left from the last search says nothing about this one. */}
        {(nodes.isPending || (nodes.isPlaceholderData && nodes.data.length === 0)) && (
          <p className="muted">{t('common.loading')}</p>
        )}
        {nodes.isError && <p className="error">{errorText(nodes.error)}</p>}
        {nodes.data?.length === 0 &&
          !nodes.isPlaceholderData &&
          (query ? (
            <p className="muted">{t('sidebar.noMatch')}</p>
          ) : (
            <EmptyState text="sidebar.empty" readOnlyText="sidebar.emptyReadOnly" />
          ))}
        {nodes.data?.map((node) => (
          <NavLink
            key={node.id}
            to={`/nodes/${node.id}`}
            className={`node-list-item${node.snippet ? ' has-snippet' : ''}`}
            onContextMenu={(e) => {
              e.preventDefault();
              // From the keyboard (Menu key, Shift+F10) there is no pointer: use the item.
              const keyboard = e.clientX === 0 && e.clientY === 0;
              const rect = e.currentTarget.getBoundingClientRect();
              nodeMenu.open(
                { id: node.id, title: displayTitle(node) },
                keyboard ? rect.left + 12 : e.clientX,
                keyboard ? rect.bottom : e.clientY,
              );
            }}
          >
            <span className="node-title">{displayTitle(node)}</span>
            {node.snippet && (
              <span className="node-snippet">
                {node.snippet.before}
                <mark>{node.snippet.match}</mark>
                {node.snippet.after}
              </span>
            )}
          </NavLink>
        ))}
        {/* The list is cut short: say so, or the rest looks deleted. */}
        {query === '' && !nodes.isPlaceholderData && shown >= LIST_LIMIT && total > shown && (
          <p className="muted">{t('sidebar.more', { shown, total })}</p>
        )}
        {query !== '' && shown >= LIST_LIMIT && (
          <p className="muted">{t('sidebar.moreMatches', { shown })}</p>
        )}
      </nav>
      {nodeMenu.element}
    </>
  );
}
