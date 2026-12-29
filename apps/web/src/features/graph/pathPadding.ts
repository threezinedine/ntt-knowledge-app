import type { FitViewOptions } from '@xyflow/react';

/** The box that lists a path (PathPanel) covers this much of the canvas's left, or top. */
const BOX_WIDTH = 430;
const BOX_HEIGHT = 310;
/** The dots of a path need at least this much room to be worth keeping clear of the box. */
const USABLE = 300;

/**
 * Where to fit a path on a canvas of this size: beside its box, else below it,
 * else anywhere (too much padding would shrink the graph to nothing).
 * `covered`: the width the open settings panel takes on the right.
 */
export function pathPadding(
  width: number,
  height: number,
  covered = 0,
): NonNullable<FitViewOptions['padding']> {
  const right = 60 + covered;
  if (width - BOX_WIDTH - right >= USABLE && height >= 400) {
    return { top: '60px', bottom: '90px', left: `${BOX_WIDTH}px`, right: `${right}px` };
  }
  if (height - BOX_HEIGHT - 130 >= 200 && width - 50 - right >= 200) {
    return { top: `${BOX_HEIGHT}px`, bottom: '130px', left: '50px', right: `${right}px` };
  }
  return 0.15;
}
