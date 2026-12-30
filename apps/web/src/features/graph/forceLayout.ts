import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type ForceLink,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import { useCallback, useEffect, useRef } from 'react';
import type { KmFlowEdge, KmFlowNode } from './flowMapping';
import type { GraphSettings } from './graphSettings';
import { layoutKey, readLayout, writeLayout } from './layoutMemory';

/**
 * Dots that arrange themselves, like Obsidian's graph: links pull their ends
 * together, every dot pushes the others away, a light pull keeps the graph
 * centred, and dots never overlap. Dragging a dot holds it under the pointer
 * and the rest follow; on release it goes back to the forces.
 *
 * Positions are the simulation's, not saved: a layout that keeps moving
 * would otherwise count as an edit (and a change to push) all the time. The
 * main graph remembers them on this device only (layoutMemory.ts).
 */

interface SimNode extends SimulationNodeDatum {
  id: string;
  r: number;
}
type SimLink = SimulationLinkDatum<SimNode>;

export type ForceSettings = Pick<
  GraphSettings,
  'centerForce' | 'repelForce' | 'linkForce' | 'linkDistance'
>;

/** Gap kept between two dots' edges. */
const COLLIDE_PADDING = 6;

export interface ForceLayout {
  /** The pointer holds these dots (a drag): they stay where it puts them. */
  hold: (dragged: readonly { id: string; position: { x: number; y: number } }[]) => void;
  /** The drag ended: the held dots join the forces again. */
  release: () => void;
  /** Gathers every dot in the middle and lets them spread out anew, each time another way. */
  rearrange: () => void;
  /** The dots are still finding their places. */
  moving: () => boolean;
}

/** d3's own pace: one step per frame of a 60 Hz screen. */
const STEP_MS = 1000 / 60;
/**
 * Opening a graph works this much of the way out before it is drawn: drawing
 * every step is what makes a phone slow, the steps themselves are cheap. A
 * graph too big to finish in time arranges the rest on screen.
 */
const WARM_UP_MS = 250;
/** How long the dots stay gathered before they burst out again (rearrange). */
const GATHERED_MS = 200;
/** How fast a dot loses speed: a share of it per step. */
const VELOCITY_DECAY = 0.35;
/** A burst starts with this much, easing off over so many steps: at full speed it is over in a blink. */
const BURST_DECAY = 0.9;
const BURST_STEPS = 60;
/** Steps between looks at the clock. */
const WARM_UP_BATCH = 5;
/** Steps one drawn frame may make up for (dots would jump, or a slow machine never catch up). */
const MAX_STEPS = 8;

/**
 * Dots in one exact row (where unplaced ones start) would stay in it for good:
 * every force between them points along the row. A little off, they spread out.
 */
export function offRow(at: { x: number; y: number }, index: number): { x: number; y: number } {
  const angle = index * 2.4; // the golden angle: no two neighbours alike
  return { x: at.x + Math.cos(angle), y: at.y + Math.sin(angle) };
}

/** `count` places packed round the middle, about `gap` apart (a sunflower's seeds). */
export function gathered(count: number, gap = 12): { x: number; y: number }[] {
  return Array.from({ length: count }, (_, i) => {
    const r = gap * Math.sqrt(i);
    return { x: r * Math.cos(i * 2.4), y: r * Math.sin(i * 2.4) };
  });
}

/** The velocity decay with `left` steps of a burst to go: back to the usual at none. */
export const burstDecay = (left: number): number =>
  VELOCITY_DECAY + (BURST_DECAY - VELOCITY_DECAY) * (left / BURST_STEPS);

/** Steps the simulation is behind after `elapsedMs` since the last one (which made one itself). */
export function missedSteps(elapsedMs: number): number {
  return Math.min(MAX_STEPS, Math.max(1, Math.round(elapsedMs / STEP_MS))) - 1;
}

/**
 * Runs the simulation while `enabled`. It reads the canvas's dots and links
 * (ids, sizes, where they are), and writes positions back through
 * `setNodes`, once per animation frame; the first arranging is mostly done
 * before the dots are drawn. `remember`: start from where they were left on
 * this device, not at all if nothing has changed since. `onSettled` fires whenever it comes to
 * rest (to fit the view; `first`: for the first time;
 * `drawn`: the dots were seen moving there).
 */
export function useForceLayout(options: {
  enabled: boolean;
  nodes: readonly KmFlowNode[];
  edges: readonly KmFlowEdge[];
  settings: ForceSettings;
  setNodes: (update: (prev: KmFlowNode[]) => KmFlowNode[]) => void;
  remember?: boolean;
  onSettled?: (first: boolean, drawn: boolean) => void;
}): ForceLayout {
  const { enabled, nodes, edges, settings, setNodes, remember = false } = options;
  const sim = useRef<Simulation<SimNode, SimLink> | null>(null);
  const byId = useRef(new Map<string, SimNode>());
  const held = useRef(new Set<string>());
  const settled = useRef(false);
  const onSettled = useRef(options.onSettled);
  useEffect(() => {
    onSettled.current = options.onSettled;
  });

  /** What the running layout is for (layoutKey), and the settle fired for one that needed no steps. */
  const key = useRef('');
  const settleFrame = useRef(0);
  const lastTick = useRef(0);
  /** The gathered dots burst out (rearrange): the steps it still takes, and its start. */
  const burstLeft = useRef(0);
  const burst = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = useCallback(
    (at: ReadonlyMap<string, SimNode>, settledKey: string | null) => {
      if (!remember || at.size === 0) return;
      writeLayout({
        key: settledKey,
        at: new Map([...at].map(([id, n]) => [id, { x: n.x ?? 0, y: n.y ?? 0 }])),
      });
    },
    [remember],
  );
  /** The dots have come to rest. */
  const settle = useCallback(
    (drawn: boolean) => {
      // An empty canvas (data not there yet) isn't the first settle.
      if (byId.current.size === 0) return;
      save(byId.current, key.current);
      const first = !settled.current;
      settled.current = true;
      onSettled.current?.(first, drawn);
    },
    [save],
  );
  /** Puts the dots on the canvas where the simulation has them. */
  const place = useCallback(() => {
    setNodes((prev) => {
      let moved = false as boolean; // set inside the map below
      const next = prev.map((n) => {
        const s = byId.current.get(n.id);
        if (!s || s.x === undefined || s.y === undefined) return n;
        if (held.current.has(n.id)) return n; // React Flow moves it
        // Under half a unit isn't worth a render (the phone draws this too).
        if (Math.abs(s.x - n.position.x) < 0.5 && Math.abs(s.y - n.position.y) < 0.5) {
          return n;
        }
        moved = true;
        return { ...n, position: { x: s.x, y: s.y } };
      });
      return moved ? next : prev; // nothing moved: no re-render at all
    });
  }, [setNodes]);

  // Start and stop.
  useEffect(() => {
    if (!enabled) return;
    let frame = 0;
    const simulation = forceSimulation<SimNode, SimLink>([])
      .alphaDecay(0.03)
      .velocityDecay(VELOCITY_DECAY)
      .on('tick', () => {
        // d3 takes one step per frame, and drawing a big graph makes frames slow:
        // catch up, or settling takes as many times longer.
        const now = performance.now();
        const missed = missedSteps(now - lastTick.current);
        lastTick.current = now;
        if (missed > 0) simulation.tick(missed);
        if (burstLeft.current > 0) {
          burstLeft.current = Math.max(0, burstLeft.current - 1 - missed);
          // At full strength until then: the slow start must not leave the graph cramped.
          simulation.velocityDecay(burstDecay(burstLeft.current)).alpha(1);
        }
        if (frame !== 0) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          place();
        });
      })
      .on('end', () => {
        settle(true);
      });
    sim.current = simulation;
    return () => {
      simulation.stop();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settleFrame.current);
      clearTimeout(burst.current);
      burstLeft.current = 0;
      // Left before they came to rest: go on from here next time.
      if (simulation.alpha() >= simulation.alphaMin()) save(byId.current, null);
      sim.current = null;
      byId.current = new Map();
      settled.current = false;
    };
  }, [enabled, place, settle, save]);

  // The dots and links (by identity, size and link structure, not position).
  const nodeKey = nodes.map((n) => `${n.id}:${String(n.data.radius)}`).join('|');
  const edgeKey = edges.map((e) => `${e.source}>${e.target}`).join('|');
  useEffect(() => {
    const simulation = sim.current;
    if (!simulation) return;
    cancelAnimationFrame(settleFrame.current); // not at rest after all
    const opening = byId.current.size === 0 && nodes.length > 0;
    const saved = opening && remember ? readLayout() : null;
    const next = new Map<string, SimNode>();
    for (const n of nodes) {
      const known = byId.current.get(n.id);
      if (known) {
        // The same object (d3 holds it): keeps its place and speed.
        known.r = n.data.radius;
        next.set(n.id, known);
      } else {
        // On opening, a dot starts where it was left, or beside a linked one that was
        // there. Otherwise where the canvas has it, give or take a hair.
        const start = saved?.at.get(n.id) ?? offRow(besideLinked(n, edges, saved?.at), next.size);
        next.set(n.id, { id: n.id, r: n.data.radius, ...start });
      }
    }
    byId.current = next;
    const simNodes = [...next.values()];
    // One spring per pair of dots, however many links (either way) join them.
    const pairs = new Map<string, SimLink>();
    for (const e of edges) {
      if (e.source === e.target || !next.has(e.source) || !next.has(e.target)) continue;
      const key = e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`;
      if (!pairs.has(key)) pairs.set(key, { source: e.source, target: e.target });
    }
    const links = [...pairs.values()];
    simulation.nodes(simNodes);
    simulation.force(
      'link',
      forceLink<SimNode, SimLink>(links).id((d) => d.id),
    );
    applyForces(simulation, settings);
    key.current = keyOf(nodes, edges, settings);
    if (opening) {
      simulation.stop();
      const known = saved !== null && simNodes.every((n) => saved.at.has(n.id));
      if (known && saved.key === key.current) simulation.alpha(0);
      else {
        simulation.alpha(known ? 0.3 : 1);
        warmUp(simulation);
      }
      place();
      if (simulation.alpha() >= simulation.alphaMin()) simulation.restart();
      // After this round of effects (a reveal is asked for in it) and with the dots in place.
      else {
        settleFrame.current = requestAnimationFrame(() => {
          settle(false);
        });
      }
    } else if (simNodes.length > 0) {
      simulation.alpha(Math.max(simulation.alpha(), 0.6)).restart();
    }
    // Positions and settings are read inside; the keys above say when to run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, nodeKey, edgeKey]);

  // Tuning the forces: apply, and let the graph move to the new balance.
  const { centerForce, repelForce, linkForce, linkDistance } = settings;
  useEffect(() => {
    const simulation = sim.current;
    if (!simulation) return;
    const tuned = keyOf(nodes, edges, { centerForce, repelForce, linkForce, linkDistance });
    if (tuned === key.current) return; // on opening: already in use
    key.current = tuned;
    cancelAnimationFrame(settleFrame.current);
    applyForces(simulation, { centerForce, repelForce, linkForce, linkDistance });
    simulation.alpha(Math.max(simulation.alpha(), 0.4)).restart();
    // Only the forces: a change of dots or links is taken in above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerForce, repelForce, linkForce, linkDistance]);

  const moving = useCallback(() => {
    const simulation = sim.current;
    return simulation !== null && simulation.alpha() >= simulation.alphaMin();
  }, []);

  return {
    moving,
    rearrange: () => {
      const simulation = sim.current;
      if (!simulation) return;
      cancelAnimationFrame(settleFrame.current);
      const places = gathered(simulation.nodes().length);
      // Any dot may get any place: pressed again, a tangled graph comes out differently.
      for (const n of simulation.nodes()) {
        const [at] = places.splice(Math.floor(Math.random() * places.length), 1);
        n.x = at?.x ?? 0;
        n.y = at?.y ?? 0;
        n.vx = 0;
        n.vy = 0;
      }
      burstLeft.current = BURST_STEPS;
      lastTick.current = performance.now();
      simulation.stop().alpha(1).velocityDecay(burstDecay(BURST_STEPS));
      place();
      // Seen together for a moment; then from the first step on (none to catch up with).
      clearTimeout(burst.current);
      burst.current = setTimeout(() => {
        lastTick.current = performance.now();
        simulation.restart();
      }, GATHERED_MS);
    },
    hold: (dragged) => {
      const simulation = sim.current;
      if (!simulation) return;
      for (const { id, position } of dragged) {
        const s = byId.current.get(id);
        if (!s) continue;
        held.current.add(id);
        s.fx = position.x;
        s.fy = position.y;
      }
      cancelAnimationFrame(settleFrame.current);
      simulation.alphaTarget(0.3).restart();
    },
    release: () => {
      const simulation = sim.current;
      for (const id of held.current) {
        const s = byId.current.get(id);
        if (s) {
          s.fx = null;
          s.fy = null;
        }
      }
      held.current.clear();
      simulation?.alphaTarget(0);
    },
  };
}

const keyOf = (
  nodes: readonly KmFlowNode[],
  edges: readonly KmFlowEdge[],
  s: ForceSettings,
): string =>
  layoutKey(
    nodes.map((n) => ({ id: n.id, radius: n.data.radius })),
    edges,
    [s.centerForce, s.repelForce, s.linkForce, s.linkDistance],
  );

/** Where a dot that was not there last time starts: at one it is linked with, if any was. */
function besideLinked(
  node: KmFlowNode,
  edges: readonly KmFlowEdge[],
  known: ReadonlyMap<string, { x: number; y: number }> | undefined,
): { x: number; y: number } {
  if (!known) return node.position;
  for (const e of edges) {
    if (e.source !== node.id && e.target !== node.id) continue;
    const at = known.get(e.source === node.id ? e.target : e.source);
    if (at) return at;
  }
  return node.position;
}

/** Steps without drawing, until it rests or the time is up. */
export function warmUp(
  simulation: Pick<Simulation<SimNode, SimLink>, 'alpha' | 'alphaMin' | 'tick'>,
  now: () => number = () => performance.now(),
): void {
  const end = now() + WARM_UP_MS;
  while (simulation.alpha() >= simulation.alphaMin() && now() < end) simulation.tick(WARM_UP_BATCH);
}

/** Changing these, or the decays above: raise FORCES_VERSION in layoutMemory.ts. */
function applyForces(simulation: Simulation<SimNode, SimLink>, s: ForceSettings): void {
  const link = simulation.force<ForceLink<SimNode, SimLink>>('link');
  link
    ?.distance((l) => s.linkDistance + (l.source as SimNode).r + (l.target as SimNode).r)
    .strength(s.linkForce);
  simulation
    .force('charge', forceManyBody<SimNode>().strength(-s.repelForce).distanceMax(1200))
    .force('x', forceX<SimNode>(0).strength(s.centerForce))
    .force('y', forceY<SimNode>(0).strength(s.centerForce))
    .force('collide', forceCollide<SimNode>((d) => d.r + COLLIDE_PADDING).strength(0.9));
}
