import type { FitViewOptions } from '@xyflow/react';

/** The box that lists a path (PathPanel) covers this much of the canvas's left, or top. */
const BOX_WIDTH = 450;
const BOX_HEIGHT = 400;
/** Its list is kept short on a phone-sized screen (styles.css). */
const NARROW_BOX_HEIGHT = 310;
/** The dots of a path need at least this much room to be worth keeping clear of the box. */
const USABLE = 300;

/**
 * Where to fit a path on a canvas of this size: beside its box, else below it,
 * else anywhere (too much padding would shrink the graph to nothing).
 * `narrow`: a phone-sized screen. `covered`: the width the open settings panel takes on the right.
 */
export function pathPadding(
  width: number,
  height: number,
  { covered = 0, narrow = false } = {},
): NonNullable<FitViewOptions['padding']> {
  const right = 60 + covered;
  const boxHeight = narrow ? NARROW_BOX_HEIGHT : BOX_HEIGHT;
  if (width - BOX_WIDTH - right >= USABLE && height >= 400) {
    return { top: '60px', bottom: '90px', left: `${BOX_WIDTH}px`, right: `${right}px` };
  }
  if (height - boxHeight - 100 >= 200 && width - 50 - right >= 200) {
    return { top: `${boxHeight}px`, bottom: '100px', left: '50px', right: `${right}px` };
  }
  return 0.15;
}
