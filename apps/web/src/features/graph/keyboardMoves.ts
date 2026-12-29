import type { OnNodesChange } from '@xyflow/react';
import { useRef } from 'react';
import { useAutosave } from '../../hooks/useAutosave';
import type { KmFlowNode } from './flowMapping';

type Position = { x: number; y: number };

/**
 * Dots moved with the arrow keys. React Flow moves them on the canvas but
 * reports no drag, so they are saved here, once the keys rest. With auto
 * layout on the forces own every place: the keys move nothing.
 */
export function useKeyboardMoves({
  auto,
  save,
  onNodesChange,
  setNodes,
}: {
  auto: boolean;
  save: (items: { id: string; position: Position }[]) => Promise<unknown>;
  onNodesChange: OnNodesChange<KmFlowNode>;
  setNodes: (update: (prev: KmFlowNode[]) => KmFlowNode[]) => void;
}) {
  /** A pointer drag is running: its moves are saved on drop, not here. */
  const pointerDrag = useRef(false);
  const moved = useRef(new Map<string, Position>());
  const autosave = useAutosave<null>(async () => {
    const items = [...moved.current].map(([id, position]) => ({ id, position }));
    moved.current = new Map();
    if (items.length === 0) return;
    try {
      await save(items);
    } catch (error) {
      // Kept for the retry, unless moved again since.
      moved.current = new Map([
        ...items.map((i): [string, Position] => [i.id, i.position]),
        ...moved.current,
      ]);
      throw error;
    }
  });
  const onChange: OnNodesChange<KmFlowNode> = (changes) => {
    if (pointerDrag.current) {
      onNodesChange(changes);
      return;
    }
    const byKeys = changes.getByType('position').filter((c) => c.dragging !== true);
    if (auto && byKeys.length > 0) {
      // React Flow has moved its own copy of the dots already: new node objects
      // make it take their places from here again.
      const ids = new Set(byKeys.map((c) => c.id));
      for (const change of byKeys) changes.remove(change);
      onNodesChange(changes);
      setNodes((prev) => prev.map((n) => (ids.has(n.id) ? { ...n } : n)));
      return;
    }
    onNodesChange(changes);
    for (const { id, position } of byKeys) if (position) moved.current.set(id, position);
    if (moved.current.size > 0) autosave.update(null);
  };
  return {
    onNodesChange: onChange,
    dragStarted: () => {
      pointerDrag.current = true;
    },
    dragStopped: (saved: readonly string[]) => {
      pointerDrag.current = false;
      for (const id of saved) moved.current.delete(id); // the drop is newer
    },
  };
}
