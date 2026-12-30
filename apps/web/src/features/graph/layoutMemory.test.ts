import { beforeEach, describe, expect, it, vi } from 'vitest';
import { layoutKey, parseLayout, readLayout, writeLayout } from './layoutMemory';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
});

describe('layoutKey', () => {
  const nodes = [
    { id: 'a', radius: 8 },
    { id: 'b', radius: 9 },
  ];
  const edges = [{ source: 'a', target: 'b' }];
  const key = layoutKey(nodes, edges, [1, 2]);
  it('is the same whatever the order of the dots', () => {
    expect(layoutKey([...nodes].reverse(), edges, [1, 2])).toBe(key);
  });
  it('changes with a dot, a size, a link or a force', () => {
    expect(layoutKey(nodes.slice(1), edges, [1, 2])).not.toBe(key);
    expect(layoutKey([{ id: 'a', radius: 7 }, ...nodes.slice(1)], edges, [1, 2])).not.toBe(key);
    expect(layoutKey(nodes, [], [1, 2])).not.toBe(key);
    expect(layoutKey(nodes, edges, [1, 3])).not.toBe(key);
  });
});

describe('the saved layout', () => {
  it('comes back as it was, to a tenth', () => {
    writeLayout({ key: 'k', at: new Map([['a', { x: 1.234, y: -5 }]]) });
    expect(readLayout()).toEqual({ key: 'k', at: new Map([['a', { x: 1.2, y: -5 }]]) });
  });
  it('leaves out what it cannot read', () => {
    expect(parseLayout(null)).toBeNull();
    expect(parseLayout('{')).toBeNull();
    expect(parseLayout('[]')).toBeNull();
    expect(parseLayout('{"key":1,"at":{"a":[1,2],"b":"x","c":[null,1]}}')).toEqual({
      key: null,
      at: new Map([['a', { x: 1, y: 2 }]]),
    });
  });
});
