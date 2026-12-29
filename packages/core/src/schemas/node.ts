import { z } from 'zod';
import { entityMetaShape, idSchema, positionSchema, propsSchema } from './common.js';
import { tagIdsSchema } from './tag.js';

export const NODE_TITLE_MAX = 200;
export const NODE_SHORT_TITLE_MAX = 60;
export const NODE_CONTENT_MAX = 1_000_000;

export const nodeTitleSchema = z.string().trim().min(1).max(NODE_TITLE_MAX);
export const nodeShortTitleSchema = z.string().trim().min(1).max(NODE_SHORT_TITLE_MAX);
export const nodeContentSchema = z.string().max(NODE_CONTENT_MAX);

export const nodeSchema = z.object({
  ...entityMetaShape,
  title: nodeTitleSchema,
  /** A second, short name ("ISA"); see names.ts. */
  shortTitle: nodeShortTitleSchema.nullable(),
  /** Show the short name instead of the title, when there is one. */
  showShort: z.boolean(),
  /** Markdown body. */
  content: nodeContentSchema,
  props: propsSchema,
  /** Position on the graph canvas; `null` until the user places it. */
  position: positionSchema.nullable(),
  /** Attached tags (attach/detach via the tag endpoints). */
  tagIds: tagIdsSchema,
});
/** Named `GraphNode` to avoid clashing with the DOM `Node` type. */
export type GraphNode = z.infer<typeof nodeSchema>;

/** Lightweight projection used by the graph canvas and pickers. */
export type NodeSummary = Pick<GraphNode, 'id' | 'title' | 'shortTitle' | 'showShort' | 'position'>;

export const createNodeInputSchema = z.strictObject({
  title: nodeTitleSchema,
  shortTitle: nodeShortTitleSchema.nullable().default(null),
  showShort: z.boolean().default(false),
  content: nodeContentSchema.default(''),
  props: propsSchema.default({}),
  position: positionSchema.nullable().default(null),
  tagIds: tagIdsSchema.default([]),
});
export type CreateNodeInput = z.input<typeof createNodeInputSchema>;
export type CreateNodeData = z.output<typeof createNodeInputSchema>;

export const updateNodeInputSchema = z.strictObject({
  title: nodeTitleSchema.optional(),
  shortTitle: nodeShortTitleSchema.nullable().optional(),
  showShort: z.boolean().optional(),
  content: nodeContentSchema.optional(),
  props: propsSchema.optional(),
  position: positionSchema.nullable().optional(),
});
export type UpdateNodeInput = z.infer<typeof updateNodeInputSchema>;

/** Most dots one drag can move (the dragged ones plus those it pushed aside). */
export const MAX_POSITIONS_PER_BATCH = 500;

/** PATCH /api/nodes/positions: canvas moves of several nodes, all or nothing. */
export const nodePositionsInputSchema = z.strictObject({
  items: z
    .array(z.strictObject({ id: idSchema, position: positionSchema }))
    .min(1)
    .max(MAX_POSITIONS_PER_BATCH),
});
export type NodePositionsInput = z.infer<typeof nodePositionsInputSchema>;

/** How many notes a list or a search answers with, unless asked for more. */
export const NODE_LIST_LIMIT = 200;

export const nodeListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(500).default(NODE_LIST_LIMIT),
});
export type NodeListQuery = z.output<typeof nodeListQuerySchema>;

/** GET /api/nodes/search (see search.ts). */
export const nodeSearchQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(NODE_TITLE_MAX),
  limit: z.coerce.number().int().min(1).max(500).default(NODE_LIST_LIMIT),
});
export type NodeSearchQuery = z.output<typeof nodeSearchQuerySchema>;

/** POST /api/nodes/delete: several notes at once; ones already gone are skipped. */
export const deleteNodesInputSchema = z.strictObject({
  ids: z.array(idSchema).min(1).max(10_000),
});
