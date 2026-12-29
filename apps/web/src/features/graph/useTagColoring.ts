import type { GraphSnapshot } from '@km/core';
import { useMemo } from 'react';
import { useNodeTags } from '../../api/queries';
import { sortTagIds, useTagIndex } from '../tags/useTagIndex';
import type { GraphSettings } from './graphSettings';
import { tagColoring, type TagColoringResult } from './tagColoring';

/**
 * The tag colours (graph settings), or undefined while they're off or still
 * loading (the dots keep their usual colour).
 */
export function useTagColoring(
  graph: GraphSnapshot | undefined,
  settings: GraphSettings,
): TagColoringResult | undefined {
  const { colorByTag: on, colorFade: fade, colorReach: reach } = settings;
  // The nodes' tags: the graph snapshot doesn't carry them.
  const nodeTags = useNodeTags(on);
  const tagIndex = useTagIndex();
  return useMemo(() => {
    if (!on || !graph || !nodeTags.data) return undefined;
    const tagColors = new Map(
      nodeTags.data.map((n) => [
        n.id,
        // In the tag tree's order, so the same tags always slice the same way.
        sortTagIds(n.tagIds, tagIndex).flatMap((x) => tagIndex.colors.get(x.tag.id) ?? []),
      ]),
    );
    return tagColoring({
      nodeIds: graph.nodes.map((n) => n.id),
      edges: graph.edges,
      tagColors,
      fade,
      reach,
    });
  }, [on, graph, nodeTags.data, tagIndex, fade, reach]);
}
