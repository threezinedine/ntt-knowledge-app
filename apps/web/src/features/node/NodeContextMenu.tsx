import { useQueryClient } from '@tanstack/react-query';
import type { SyncStatus } from '@km/core';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../../api/client';
import { keys, useDeleteNodes, useGraph, useTagLink, useUpdateNode } from '../../api/queries';
import { useBindings } from '../../commands/keybindingStore';
import { openQuickPick } from '../../commands/quickInputStore';
import { ContextMenu, type MenuItem } from '../../components/ContextMenu';
import { showToast } from '../../components/toast';
import { useI18n } from '../../i18n/context';
import { isNativeApp, useReadOnly } from '../readOnly';
import { useTagIndex } from '../tags/useTagIndex';
import { useUndoToast } from '../undo/useUndo';
import { NEW_NODE_STATE } from './navState';

export interface MenuNode {
  id: string;
  /** The name it shows. */
  title: string;
}

/** Navigation state asking the graph to centre on a node. */
export interface RevealState {
  revealNodeId: string;
}

export function revealNodeId(state: unknown): string | null {
  return typeof state === 'object' &&
    state !== null &&
    'revealNodeId' in state &&
    typeof state.revealNodeId === 'string'
    ? state.revealNodeId
    : null;
}

/**
 * Right-click menu for a node, wherever it is shown (sidebar list, graph):
 * open, rename, tags, reveal in graph, copy title/link, delete. Returns an
 * opener and the element to render.
 */
const READ_ONLY_ITEMS = new Set(['open', 'reveal', 'copy-title', 'copy-link']);

export function useNodeContextMenu({
  onFindPath,
}: {
  /** The graph: shows the shortest path to another note (asked for when not given). */
  onFindPath?: (from: MenuNode, to?: MenuNode) => void;
} = {}): {
  /** `group`: the selected nodes it is one of; with several, the menu is for all of them. */
  open: (node: MenuNode, x: number, y: number, group?: readonly MenuNode[]) => void;
  /** Asks, then deletes them (the graph's Delete key). */
  askDelete: (nodes: readonly MenuNode[]) => void;
  element: ReactNode;
} {
  const { t, errorText } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const index = useTagIndex();
  const link = useTagLink('nodes');
  const deleteNodes = useDeleteNodes();
  const deleted = useUndoToast();
  const updateNode = useUpdateNode();
  const graphNodes = useGraph().data?.nodes;
  const bindings = useBindings();
  const readOnly = useReadOnly();
  const [menu, setMenu] = useState<{
    node: MenuNode;
    group: readonly MenuNode[];
    x: number;
    y: number;
  } | null>(null);
  const [confirming, setConfirming] = useState<readonly MenuNode[] | null>(null);

  const close = useCallback(() => {
    setMenu(null);
  }, []);
  const open = useCallback(
    (node: MenuNode, x: number, y: number, group: readonly MenuNode[] = []) => {
      setMenu({ node, group, x, y });
    },
    [],
  );
  const askDelete = (nodes: readonly MenuNode[]) => {
    if (!readOnly && nodes.length > 0) setConfirming(nodes);
  };

  const pickTags = async (node: MenuNode) => {
    try {
      const fresh = await qc.query({
        queryKey: keys.node(node.id),
        queryFn: () => api.nodes.get(node.id),
      });
      const attached = new Set(fresh.tagIds);
      openQuickPick({
        placeholder: t('nodeMenu.tagsPlaceholder', { title: node.title }),
        items: index.flat.map((n) => ({
          id: n.tag.id,
          label: n.path.join(' / '),
          current: attached.has(n.tag.id),
          description: attached.has(n.tag.id) ? t('nodeMenu.tagRemove') : t('nodeMenu.tagAdd'),
          run: () => {
            link.mutate(
              { ownerId: node.id, tagId: n.tag.id, attached: !attached.has(n.tag.id) },
              {
                onError: (err) => {
                  showToast(errorText(err));
                },
              },
            );
          },
        })),
      });
    } catch (err) {
      showToast(errorText(err));
    }
  };

  const copy = (text: string, done: string) => {
    navigator.clipboard.writeText(text).then(
      () => {
        showToast(done);
      },
      () => {
        showToast(t('nodeMenu.copyFailed'));
      },
    );
  };

  /** Where a link to a note opens: this site, or for the phone app (its own address opens nowhere else) the hub's. */
  const linkBase = (): string | null => {
    if (!isNativeApp()) return window.location.origin;
    const status = qc.getQueryData<SyncStatus>(keys.sync);
    return status?.connected === true ? status.hubUrl : null;
  };
  // Read-only (phone app): only the items that change nothing.
  const items = (node: MenuNode): MenuItem[] =>
    allItems(node).filter(
      (i) =>
        (!readOnly || READ_ONLY_ITEMS.has(i.id)) && (i.id !== 'copy-link' || linkBase() !== null),
    );
  /** Switches between the note's two names; only for a note that has two. */
  const nameItems = (id: string): MenuItem[] => {
    const names = graphNodes?.find((n) => n.id === id);
    if (!names || names.shortTitle === null) return [];
    const showShort = !names.showShort;
    return [
      {
        id: 'toggle-name',
        label: t('nodeMenu.showName', {
          name: showShort ? names.shortTitle : names.title,
        }),
        keys: bindings.get('km.node.toggleShortName')?.[0],
        onSelect: () => {
          updateNode.mutate(
            { id, patch: { showShort } },
            {
              onError: (err) => {
                showToast(errorText(err));
              },
            },
          );
        },
      },
    ];
  };
  const allItems = (node: MenuNode): MenuItem[] => [
    {
      id: 'open',
      label: t('nodeMenu.open'),
      onSelect: () => void navigate(`/nodes/${node.id}`),
    },
    {
      id: 'rename',
      label: t('nodeMenu.rename'),
      keys: bindings.get('km.node.rename')?.[0],
      // The node page opens with the title selected (as for a new node).
      onSelect: () => void navigate(`/nodes/${node.id}`, { state: NEW_NODE_STATE }),
    },
    ...nameItems(node.id),
    {
      id: 'tags',
      label: t('nodeMenu.tags'),
      disabled: index.flat.length === 0,
      onSelect: () => void pickTags(node),
    },
    {
      id: 'reveal',
      label: t('nodeMenu.reveal'),
      onSelect: () =>
        void navigate('/', {
          state: { revealNodeId: node.id } satisfies RevealState,
          replace: location.pathname === '/', // no duplicate history entry
        }),
    },
    ...(onFindPath
      ? [
          {
            id: 'find-path',
            label: t('nodeMenu.findPath'),
            disabled: (graphNodes?.length ?? 0) < 2,
            onSelect: () => {
              onFindPath(node);
            },
          },
        ]
      : []),
    {
      id: 'copy-title',
      label: t('nodeMenu.copyTitle'),
      separatorBefore: true,
      onSelect: () => {
        copy(node.title, t('nodeMenu.copiedTitle'));
      },
    },
    {
      id: 'copy-link',
      label: t('nodeMenu.copyLink'),
      onSelect: () => {
        copy(`${linkBase() ?? ''}/nodes/${node.id}`, t('nodeMenu.copiedLink'));
      },
    },
    {
      id: 'delete',
      label: t('nodeMenu.delete'),
      danger: true,
      separatorBefore: true,
      onSelect: () => {
        askDelete([node]);
      },
    },
  ];

  /** Two dots: from the one that was right-clicked to the other. */
  const pathItems = (from: MenuNode, group: readonly MenuNode[]): MenuItem[] => {
    const to = group.find((n) => n.id !== from.id);
    return onFindPath && to && group.length === 2
      ? [
          {
            id: 'find-path',
            label: t('nodeMenu.showPath'),
            keys: bindings.get('km.graph.findPath')?.[0],
            onSelect: () => {
              onFindPath(from, to);
            },
          },
        ]
      : [];
  };
  const groupItems = (node: MenuNode, group: readonly MenuNode[]): MenuItem[] => [
    ...pathItems(node, group),
    {
      id: 'delete',
      label: t('nodeMenu.deleteMany', { count: group.length }),
      danger: true,
      separatorBefore: group.length === 2 && onFindPath !== undefined,
      onSelect: () => {
        askDelete(group);
      },
    },
  ];
  const forGroup = menu !== null && menu.group.length > 1 && !readOnly;

  const element = (
    <>
      {menu && (
        <ContextMenu
          label={
            forGroup
              ? t('nodeMenu.labelMany', { count: menu.group.length })
              : t('nodeMenu.label', { title: menu.node.title })
          }
          x={menu.x}
          y={menu.y}
          items={forGroup ? groupItems(menu.node, menu.group) : items(menu.node)}
          onClose={close}
        />
      )}
      {confirming && (
        <ConfirmDelete
          nodes={confirming}
          pending={deleteNodes.isPending}
          error={deleteNodes.isError ? errorText(deleteNodes.error) : null}
          onCancel={() => {
            deleteNodes.reset();
            setConfirming(null);
          }}
          onConfirm={() => {
            const ids = confirming.map((n) => n.id);
            const only = confirming.length === 1 ? confirming[0] : undefined;
            // Not mutate's own onSuccess: on the deleted note's page (its local graph)
            // this menu is gone by then, and TanStack would skip the callback.
            void deleteNodes.mutateAsync(ids).then(
              () => {
                setConfirming(null);
                deleted(
                  only
                    ? t('nodeMenu.deleted', { title: only.title })
                    : t('nodeMenu.deletedMany', { count: ids.length }),
                  {
                    what: { nodes: ids },
                    name: only?.title ?? t('nodeMenu.manyNodes', { count: ids.length }),
                  },
                );
                if (ids.some((id) => location.pathname === `/nodes/${id}`)) void navigate('/');
              },
              () => undefined, // shown in the dialog
            );
          }}
        />
      )}
    </>
  );
  return { open, askDelete, element };
}

function ConfirmDelete({
  nodes,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  nodes: readonly MenuNode[];
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const returnTo = document.activeElement;
    ref.current?.showModal();
    return () => {
      if (returnTo instanceof HTMLElement && returnTo.isConnected) returnTo.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-label={t('nodeMenu.deleteTitle')}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <p>
        {nodes.length === 1
          ? t('nodeMenu.deleteConfirm', { title: nodes[0]?.title ?? '' })
          : t('nodeMenu.deleteManyConfirm', { count: nodes.length })}
      </p>
      {error && <p className="error">{error}</p>}
      <div className="dialog-actions">
        <button type="button" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button type="button" className="danger" autoFocus disabled={pending} onClick={onConfirm}>
          {t('nodeMenu.delete')}
        </button>
      </div>
    </dialog>
  );
}
