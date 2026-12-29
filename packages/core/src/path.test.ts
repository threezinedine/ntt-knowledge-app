import { describe, expect, it } from 'vitest';
import { shortestPath } from './path.js';

const link = (fromId: string, toId: string, id = `${fromId}${toId}`) => ({ id, fromId, toId });
/** "a>b" with the arrow, "a<b" against it. */
const read = (edges: ReturnType<typeof link>[], from: string, to: string) =>
  shortestPath(edges, from, to)?.map((s) => `${s.forward ? '>' : '<'}${s.nodeId}`);

describe('shortestPath', () => {
  it('takes the fewest links, either way along them', () => {
    const edges = [link('a', 'b'), link('b', 'c'), link('c', 'd'), link('d', 'a')];
    expect(read(edges, 'a', 'c')).toEqual(['>b', '>c']);
    expect(read(edges, 'a', 'd')).toEqual(['<d']);
    expect(read(edges, 'c', 'a')).toEqual(['<b', '<a']);
  });

  it('is null when nothing joins them, and empty from a note to itself', () => {
    expect(shortestPath([link('a', 'b'), link('c', 'd')], 'a', 'd')).toBeNull();
    expect(shortestPath([], 'a', 'b')).toBeNull();
    expect(shortestPath([link('a', 'a')], 'a', 'a')).toEqual([]);
  });

  it('prefers a link that points the path’s way, and ignores self-loops', () => {
    const edges = [link('a', 'a'), link('b', 'a', 'back'), link('a', 'b', 'there')];
    expect(shortestPath(edges, 'a', 'b')).toMatchObject([{ edge: { id: 'there' }, forward: true }]);
    expect(shortestPath(edges, 'b', 'a')).toMatchObject([{ edge: { id: 'back' }, forward: true }]);
  });

  it('copes with a long chain', () => {
    const edges = Array.from({ length: 20_000 }, (_, i) => link(`n${i}`, `n${i + 1}`));
    expect(shortestPath(edges, 'n0', 'n20000')).toHaveLength(20_000);
  });
});
