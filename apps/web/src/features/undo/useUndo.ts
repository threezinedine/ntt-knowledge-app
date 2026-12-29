import { useSyncExternalStore } from 'react';
import { ApiError } from '../../api/client';
import { useDeleteEdges, useRestore, useUpdateEdge } from '../../api/queries';
import { useBindings } from '../../commands/keybindingStore';
import { useCommandHandler } from '../../commands/registry';
import { showToast } from '../../components/toast';
import { useI18n } from '../../i18n/context';
import { useReadOnly } from '../readOnly';
import { canUndo, pushUndo, returnUndo, subscribeUndo, takeUndo, type UndoItem } from './undoStack';

/** Takes back a delete or a link move (the last one by default) and says so. */
function useUndo(): (item?: UndoItem) => Promise<void> {
  const restore = useRestore();
  const updateEdge = useUpdateEdge();
  const { t, errorText } = useI18n();
  return async (wanted) => {
    const item = takeUndo(wanted);
    if (!item) return;
    try {
      if ('move' in item) await updateEdge.mutateAsync(item.move);
      else await restore(item.what);
      showToast(t('undo.done', { name: item.name }));
    } catch (error) {
      // Still deleted: it can be tried again (say, once the clashing tag is renamed),
      // unless there is nothing left to bring back.
      if (!(error instanceof ApiError && error.status === 404)) returnUndo(item);
      showToast(errorText(error));
    }
  };
}

/** Call after a delete (or a link move): tells it in a toast with an Undo button. */
export function useUndoToast(): (text: string, item: UndoItem) => void {
  const undo = useUndo();
  const { t } = useI18n();
  const bindings = useBindings();
  return (text, item) => {
    pushUndo(item);
    showToast(text, {
      label: t('undo.button'),
      keys: bindings.get('km.undo')?.[0],
      run: () => void undo(item),
    });
  };
}

/** Deletes links and offers to take it back. Several at once are one undo. */
export function useDeleteLinks() {
  const deleteEdges = useDeleteEdges();
  const deleted = useUndoToast();
  const { t } = useI18n();
  const run = async (links: readonly { id: string; name: string }[]) => {
    const [first] = links;
    if (!first) return;
    try {
      await deleteEdges.mutateAsync(links.map((l) => l.id));
    } catch {
      return; // the caller shows `error`
    }
    const one = links.length === 1;
    deleted(
      one
        ? t('edgeMenu.deleted', { name: first.name })
        : t('edgeMenu.deletedMany', { count: links.length }),
      {
        what: { edges: links.map((l) => l.id) },
        name: one ? first.name : t('edgeMenu.manyLinks', { count: links.length }),
      },
    );
  };
  return {
    deleteLinks: (links: readonly { id: string; name: string }[]) => void run(links),
    error: deleteEdges.isError ? deleteEdges.error : null,
  };
}

/** "Undo": while there is something to take back. Mounted once, by App. */
export function UndoCommand() {
  const undo = useUndo();
  const available = useSyncExternalStore(subscribeUndo, canUndo);
  const readOnly = useReadOnly();
  useCommandHandler('km.undo', () => void undo(), available && !readOnly);
  return null;
}
