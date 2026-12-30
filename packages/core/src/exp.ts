import { z } from 'zod';
import { idSchema } from './schemas/common.js';

/**
 * EXP and levels per field of knowledge. A field is a tag; its EXP comes
 * from the nodes tagged with it or with any tag below it (each node counted
 * once per field). A node is worth a base amount plus a capped bonus for how
 * much it says, so writing more pays, but padding a note doesn't run away,
 * plus a capped bonus for its answered 5 Whys, more the deeper they dig, and
 * one for the notes it is linked to.
 *
 * Listing notes alone doesn't carry a field up: at every third level it is stuck
 * (a bottleneck) until it is deep enough too, see `bottlenecks`.
 *
 * The numbers live in a server-side config file (see `levelConfigSchema`):
 * whoever runs the server tunes them; the app has no API to change them.
 */

/** Level 1 starts at 0 EXP; level n+1 needs 25·n·(n+1) in total (50, 150, 300, …). */
export const DEFAULT_LEVEL_THRESHOLDS: readonly number[] = Array.from(
  { length: 29 },
  (_, i) => 25 * (i + 1) * (i + 2),
);

const bottleneckSchema = z.strictObject({
  level: z.number().int().positive(),
  /** EXP needed from the notes' text. */
  content: z.number().int().nonnegative(),
  /** EXP needed from their 5 Whys. */
  whys: z.number().int().nonnegative(),
  /** Notes to spread it over: each one counts for no more than its share of the two above, rounded up. */
  notes: z.number().int().positive().default(1),
});
const bottleneckList = <T extends z.ZodType<{ level: number }>>(entry: T) =>
  z
    .array(entry)
    .refine((b) => b.every((v, i) => i === 0 || v.level > (b[i - 1]?.level ?? 0)), {
      message: 'bottlenecks must be in order of level',
    })
    .optional();

export const levelConfigSchema = z.strictObject({
  /** EXP every node tagged with the field earns. */
  expPerNode: z.number().int().nonnegative().default(10),
  /** One bonus EXP per this many words of content... */
  wordsPerExp: z.number().int().positive().default(20),
  /** ...up to this much bonus per node. */
  maxContentExpPerNode: z.number().int().nonnegative().default(50),
  /**
   * EXP for an answered top-level 5 Whys question; each level deeper earns
   * twice its parent's (depth d: expPerWhy · 2^(d-1)). Unanswered whys earn 0.
   */
  expPerWhy: z.number().int().nonnegative().default(5),
  /** ...up to this much per node, all its sessions together. */
  maxWhysExpPerNode: z.number().int().nonnegative().default(200),
  /** EXP for each other note it is linked to, either direction (two links to one note count once). */
  expPerLink: z.number().int().nonnegative().default(5),
  /** ...up to this much per node. */
  maxLinksExpPerNode: z.number().int().nonnegative().default(50),
  /**
   * Total EXP needed to reach level 2, 3, ... (strictly increasing). Level 1
   * starts at 0; the last entry reaches the top level.
   */
  levelThresholds: z
    .array(z.number().int().positive())
    .min(1)
    .refine((t) => t.every((v, i) => i === 0 || v > (t[i - 1] ?? 0)), {
      message: 'levelThresholds must be strictly increasing',
    })
    .default([...DEFAULT_LEVEL_THRESHOLDS]),
  /**
   * Levels a field can't leave before it is deep enough: EXP from text and from
   * 5 Whys, spread over enough notes. Left out: every third level, worked out
   * from this table (`bottlenecks`); an empty list: none.
   */
  bottlenecks: bottleneckList(bottleneckSchema),
});
/**
 * How a device reads the table its hub sent: keys it doesn't know (a newer hub)
 * are left out, so they don't cost it the rest. The hub's own file stays strict.
 */
export const receivedLevelConfigSchema = levelConfigSchema
  .strip()
  .extend({ bottlenecks: bottleneckList(bottleneckSchema.strip()) });
export type LevelConfig = z.output<typeof levelConfigSchema>;

export const DEFAULT_LEVEL_CONFIG: LevelConfig = levelConfigSchema.parse({});

/** Words in markdown content: runs of letters/digits (Vietnamese syllables count one each). */
export function countWords(content: string): number {
  return content.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

/** A node's EXP for what it says, from its content's word count (see `countWords`), capped. */
export function contentExp(words: number, config: LevelConfig): number {
  return Math.min(config.maxContentExpPerNode, Math.floor(words / config.wordsPerExp));
}

/** What a node is worth with its text alone. */
export function nodeExp(words: number, config: LevelConfig): number {
  return config.expPerNode + contentExp(words, config);
}

/**
 * A node's 5 Whys EXP, from the depth of each answered why in all its
 * sessions (see `answeredWhyDepths`): doubles per level, capped per node.
 */
export function whysExp(depths: readonly number[], config: LevelConfig): number {
  let total = 0;
  for (const depth of depths) {
    total += config.expPerWhy * 2 ** (depth - 1);
    if (total >= config.maxWhysExpPerNode) return config.maxWhysExpPerNode;
  }
  return total;
}

/** A node's EXP for being linked to `linked` other notes, capped per node. */
export function linksExp(linked: number, config: LevelConfig): number {
  return Math.min(config.maxLinksExpPerNode, linked * config.expPerLink);
}

/** What one node is worth to each of its fields: content, 5 Whys and links EXP. */
export function nodeTotalExp(
  node: Pick<ExpNode, 'words' | 'whyDepths' | 'linked'>,
  config: LevelConfig,
): number {
  return (
    nodeExp(node.words, config) + whysExp(node.whyDepths, config) + linksExp(node.linked, config)
  );
}

export interface LevelProgress {
  level: number;
  /** Total EXP at which the current level started. */
  levelStartExp: number;
  /** Total EXP for the next level; null at the top level. */
  nextLevelExp: number | null;
}

/** The level that much EXP is worth, bottlenecks aside (see `fieldProgress`). */
export function levelFor(exp: number, config: LevelConfig): LevelProgress {
  const thresholds = config.levelThresholds;
  let reached = 0;
  while (reached < thresholds.length && exp >= (thresholds[reached] ?? Infinity)) reached++;
  return {
    level: reached + 1,
    levelStartExp: reached === 0 ? 0 : (thresholds[reached - 1] ?? 0),
    nextLevelExp: thresholds[reached] ?? null,
  };
}

export type Bottleneck = z.output<typeof bottleneckSchema>;

const BOTTLENECK_EVERY = 3;
/** How much of the next level's EXP must be deep: this much more at each one... */
const DEPTH_SHARE_STEP = 0.1;
/** ...until depth weighs as much as listing notes and links. */
const MAX_DEPTH_SHARE = 0.5;
/**
 * The text's part of it; 5 Whys are the rest. Small, as an answer of a line or
 * two is worth as much as hundreds of words: this asks about the same effort of both.
 */
const CONTENT_SHARE = 0.15;

/**
 * The levels a field gets stuck at: the config's own, or every third one,
 * asking for more each time. Never for what the config gives no EXP for: the
 * other source has to make up for it. The depth must come from as many notes as
 * the level's number, so a few deep ones among fifty titles won't do.
 */
export function bottlenecks(config: LevelConfig): readonly Bottleneck[] {
  if (config.bottlenecks) return config.bottlenecks;
  const textCounts = config.maxContentExpPerNode > 0;
  const whysCount = config.expPerWhy > 0 && config.maxWhysExpPerNode > 0;
  if (!textCounts && !whysCount) return [];
  const contentShare = !textCounts ? 0 : whysCount ? CONTENT_SHARE : 1;
  const out: Bottleneck[] = [];
  const top = config.levelThresholds.length;
  for (let level = BOTTLENECK_EVERY; level <= top; level += BOTTLENECK_EVERY) {
    const share = Math.min(MAX_DEPTH_SHARE, (level / BOTTLENECK_EVERY) * DEPTH_SHARE_STEP);
    const deep = Math.round((config.levelThresholds[level - 1] ?? 0) * share);
    const content = Math.round(deep * contentShare);
    out.push({ level, content, whys: deep - content, notes: level });
  }
  return out;
}

/** What a field's notes add up to. */
export interface FieldTotals {
  /** All of it, also what a bottleneck holds back. */
  exp: number;
  /** The part from the text of each note that has any. */
  content: number[];
  /** The part from the 5 Whys of each note that has any. */
  whys: number[];
  nodeCount: number;
}

/** What a stuck field still lacks, in things to do; 0 = enough of that. */
export const stuckFieldSchema = z.object({
  /** More words, in all (about: each note's are rounded down to whole EXP)... */
  words: z.number().int().nonnegative(),
  /** ...in at least this many notes, as one counts only up to its share. */
  wordNotes: z.number().int().nonnegative(),
  /** More 5 Whys, as answered chains `CHAIN_DEPTH` deep (about: deeper ones are worth more)... */
  chains: z.number().int().nonnegative(),
  /** ...in at least this many notes. */
  chainNotes: z.number().int().nonnegative(),
  /** EXP earned beyond the bottleneck, counted as soon as the field is through. */
  saved: z.number().int().nonnegative(),
});
export type StuckField = z.infer<typeof stuckFieldSchema>;

/** 5 Whys are asked for in chains this deep. */
export const CHAIN_DEPTH = 3;

export interface FieldProgress extends LevelProgress {
  /** Counted so far: at a bottleneck it stands still at the next level's EXP. */
  exp: number;
  /** What is missing to go on; null when nothing holds the field back. */
  bottleneck: StuckField | null;
}

/** What is still missing of `needed`, when each of `notes` notes counts for its share at most. */
function missingDepth(
  earned: readonly number[],
  needed: number,
  notes: number,
  /** The most one note can earn of it. */
  maxPerNote: number,
) {
  const perNote = Math.max(1, Math.min(maxPerNote, Math.ceil(needed / notes)));
  const counted = earned.reduce((sum, exp) => sum + Math.min(exp, perNote), 0);
  const exp = Math.max(0, needed - counted);
  return { exp, perNote, notes: Math.ceil(exp / perNote) };
}

/**
 * A field's level. It climbs by total EXP up to the first bottleneck it isn't
 * deep enough for, and stands still there; what it earns meanwhile is kept, so
 * getting through can be worth several levels at once.
 */
export function fieldProgress(totals: FieldTotals, config: LevelConfig): FieldProgress {
  for (const gate of bottlenecks(config)) {
    const needed = config.levelThresholds[gate.level - 1];
    if (needed === undefined || totals.exp < needed) break; // not there yet
    const content = missingDepth(
      totals.content,
      gate.content,
      gate.notes,
      config.maxContentExpPerNode,
    );
    const whys = missingDepth(totals.whys, gate.whys, gate.notes, config.maxWhysExpPerNode);
    if (content.exp + whys.exp === 0) continue;
    const chain = whysExp(
      Array.from({ length: CHAIN_DEPTH }, (_, i) => i + 1),
      config,
    );
    return {
      exp: needed,
      level: gate.level,
      levelStartExp: config.levelThresholds[gate.level - 2] ?? 0,
      nextLevelExp: needed,
      bottleneck: {
        words: content.exp * config.wordsPerExp,
        wordNotes: content.notes,
        // A chain counts for no more than its note does.
        chains: Math.ceil(whys.exp / Math.max(1, Math.min(chain, whys.perNote))),
        chainNotes: whys.notes,
        saved: totals.exp - needed,
      },
    };
  }
  return { exp: totals.exp, ...levelFor(totals.exp, config), bottleneck: null };
}

export interface ExpTag {
  id: string;
  parentId: string | null;
}
export interface ExpNode {
  /** `countWords(content)`, cached in the database. */
  words: number;
  tagIds: readonly string[];
  /** Depth of every answered why in the node's sessions (`answeredWhyDepths`). */
  whyDepths: readonly number[];
  /** How many other live nodes it has a link with. */
  linked: number;
}

const noTotals = (): FieldTotals => ({ exp: 0, content: [], whys: [], nodeCount: 0 });

/**
 * Per tag: EXP from the distinct nodes tagged with it or a descendant, and
 * what each gives for depth, and how many such nodes there are. Tags without
 * nodes are included with 0.
 */
export function computeTagExp(
  tags: readonly ExpTag[],
  nodes: readonly ExpNode[],
  config: LevelConfig,
): Map<string, FieldTotals> {
  const parentOf = new Map(tags.map((t) => [t.id, t.parentId]));
  const out = new Map(tags.map((t) => [t.id, noTotals()]));
  for (const node of nodes) {
    const fields = new Set<string>();
    for (const tagId of node.tagIds) {
      // Walk up to the root; `fields` doubles as the cycle guard.
      for (let id: string | null = tagId; id !== null && !fields.has(id);) {
        if (!parentOf.has(id)) break; // unknown or deleted tag
        fields.add(id);
        id = parentOf.get(id) ?? null;
      }
    }
    if (fields.size === 0) continue;
    const exp = nodeTotalExp(node, config);
    const content = contentExp(node.words, config);
    const whys = whysExp(node.whyDepths, config);
    for (const id of fields) {
      const entry = out.get(id);
      if (entry) {
        entry.exp += exp;
        if (content > 0) entry.content.push(content);
        if (whys > 0) entry.whys.push(whys);
        entry.nodeCount += 1;
      }
    }
  }
  return out;
}

export const tagExpSchema = z.object({
  tagId: idSchema,
  exp: z.number().int().nonnegative(),
  nodeCount: z.number().int().nonnegative(),
  level: z.number().int().positive(),
  levelStartExp: z.number().int().nonnegative(),
  nextLevelExp: z.number().int().positive().nullable(),
  /** Set while the field is stuck (see `FieldProgress`). */
  bottleneck: stuckFieldSchema.nullable(),
});
export type TagExp = z.infer<typeof tagExpSchema>;

/** GET /api/exp */
export const expSnapshotSchema = z.object({
  maxLevel: z.number().int().positive(),
  tags: z.array(tagExpSchema),
});
export type ExpSnapshot = z.infer<typeof expSnapshotSchema>;

export function expSnapshot(
  tags: readonly ExpTag[],
  nodes: readonly ExpNode[],
  config: LevelConfig,
): ExpSnapshot {
  const totals = computeTagExp(tags, nodes, config);
  return {
    maxLevel: config.levelThresholds.length + 1,
    tags: tags.map((t) => {
      const field = totals.get(t.id) ?? noTotals();
      return { tagId: t.id, nodeCount: field.nodeCount, ...fieldProgress(field, config) };
    }),
  };
}

/** GET /api/exp/nodes: every live node's own EXP (what it adds to each of its fields). */
export interface NodeExp {
  id: string;
  exp: number;
  tagIds: string[];
}
