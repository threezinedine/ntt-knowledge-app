import { describe, expect, it } from 'vitest';
import { canUndo, pushUndo, returnUndo, takeUndo, type UndoItem } from './undoStack';

const item = (name: string): UndoItem => ({ what: { nodes: [name] }, name });

describe('undo stack', () => {
  it('gives the newest first, each once', () => {
    const [a, b, c] = [item('a'), item('b'), item('c')];
    for (const x of [a, b, c]) pushUndo(x);
    expect(takeUndo(b)).toBe(b);
    expect(takeUndo(b)).toBeUndefined();
    expect(takeUndo()).toBe(c);
    expect(takeUndo()).toBe(a);
    expect(canUndo()).toBe(false);
    expect(takeUndo()).toBeUndefined();
  });

  it('one that failed goes behind the others', () => {
    const [a, b] = [item('a'), item('b')];
    pushUndo(a);
    pushUndo(b);
    takeUndo();
    returnUndo(b);
    expect(takeUndo()).toBe(a);
    expect(takeUndo()).toBe(b);
  });
});
