import type { GraphNode } from './schemas/node.js';
import type { Props } from './schemas/common.js';

/**
 * A note's two names: its title ("Instruction Set Architecture") and an
 * optional short one ("ISA"). Search and wikilinks know both; everywhere else
 * shows one, chosen per note (`showShort`, the user's design).
 */
export type NodeNames = Pick<GraphNode, 'title' | 'shortTitle' | 'showShort'>;

/** The name to show. */
export const displayTitle = (n: NodeNames): string =>
  n.showShort && n.shortTitle !== null ? n.shortTitle : n.title;

/** The name not shown, if there is one. */
export const hiddenTitle = (n: NodeNames): string | null =>
  n.shortTitle === null ? null : n.showShort ? n.title : n.shortTitle;

/** Both, for text read without the app's context (AI prompts): "Instruction Set Architecture (ISA)". */
export const fullName = (n: NodeNames): string =>
  n.shortTitle === null ? n.title : `${n.title} (${n.shortTitle})`;

/**
 * Where the short name lives: two keys of the node's props, so the tables and
 * SNAPSHOT_FORMAT stay as they are (versions keep their hash, older apps still
 * read them). The API never shows them among `props`.
 */
const SHORT_TITLE = 'km.shortTitle';
const SHOW_SHORT = 'km.showShort';

/** Stored props → the names in them and the user's own props. */
export function unpackProps(
  stored: Record<string, unknown>,
): Pick<GraphNode, 'props' | 'shortTitle' | 'showShort'> {
  const { [SHORT_TITLE]: short, [SHOW_SHORT]: show, ...props } = stored;
  return {
    props: props as Props,
    shortTitle: typeof short === 'string' && short.trim() !== '' ? short.trim() : null,
    showShort: show === true,
  };
}

export function packProps(n: Pick<GraphNode, 'props' | 'shortTitle' | 'showShort'>): Props {
  return {
    ...unpackProps(n.props).props,
    ...(n.shortTitle === null ? {} : { [SHORT_TITLE]: n.shortTitle }),
    ...(n.showShort ? { [SHOW_SHORT]: true } : {}),
  };
}
