import {
  nodeShortTitleSchema,
  nodeTitleSchema,
  type GraphNode,
  type UpdateNodeInput,
} from '@km/core';

export type NodeDraft = Pick<GraphNode, 'title' | 'content'> & {
  /** Blank: the note has no short name. */
  shortTitle: string;
};

/**
 * Builds the PATCH for a draft, field by field: content is always saved, while
 * an invalid title (e.g. temporarily blank) is simply left out. An invalid
 * field must never block saving the others, or typed text gets lost.
 */
export function draftToPatch(draft: NodeDraft): UpdateNodeInput {
  const patch: UpdateNodeInput = { content: draft.content };
  const title = nodeTitleSchema.safeParse(draft.title);
  if (title.success) patch.title = title.data;
  if (draft.shortTitle.trim() === '') patch.shortTitle = null;
  else {
    const short = nodeShortTitleSchema.safeParse(draft.shortTitle);
    if (short.success) patch.shortTitle = short.data;
  }
  return patch;
}
