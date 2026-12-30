import { displayTitle, fullName, nodeTitleSchema, shortestPath } from '@km/core';
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  ControlButton,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type EdgeTypes,
  type FitViewOptions,
  type NodeTypes,
  type OnBeforeDelete,
} from '@xyflow/react';
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type SubmitEvent,
} from 'react';
import { useLocation, useNavigate } from 'react-router';
import {
  useCreateEdge,
  useCreateNode,
  useGraph,
  useMovePositions,
  useSyncWikilinks,
  useWikilinks,
  useUpdateEdge,
} from '../../api/queries';
import { runCommand, useCommandHandler } from '../../commands/registry';
import { openQuickPick } from '../../commands/quickInputStore';
import { useBindings } from '../../commands/keybindingStore';
import { readJson, writeJson } from '../../commands/storage';
import { useCommandTooltip } from '../../commands/useCommandTooltip';
import { useI18n } from '../../i18n/context';
import { revealNodeId, useNodeContextMenu } from '../node/NodeContextMenu';
import { SettingsIcon } from '../../components/icons';
import { ContextMenu, type MenuItem } from '../../components/ContextMenu';
import { showToast } from '../../components/toast';
import { useDeleteLinks, useUndoToast } from '../undo/useUndo';
import { NEW_NODE_STATE } from '../node/navState';
import { CircleNode } from './CircleNode';
import { useEdgeContextMenu } from './EdgeContextMenu';
import { experimental3d } from './experimental3d';
import { shadingOn, useGraphSettings } from './graphSettings';
import { GraphSettingsPanel } from './GraphSettingsPanel';
import { pushAway, type Circle } from './collide';
import { useForceLayout } from './forceLayout';
import { EdgeRenameContext, FloatingEdge, GraphMarkers, type EdgeRename } from './FloatingEdge';
import {
  toFlowEdges,
  toFlowNodes,
  toWikilinkEdges,
  type KmFlowEdge,
  type KmFlowNode,
  type KmNodeData,
} from './flowMapping';
import { edgeIdAt } from './edgeAt';
import { useGraphAriaLabels } from './ariaLabels';
import { EdgeMoveContext, type EdgeMove, type MoveEdge } from './edgeMove';
import { useKeyboardMoves } from './keyboardMoves';
import { readViewport, writeViewport } from './viewportMemory';
import { WikilinkEdge } from './WikilinkEdge';
import { useTagColoring } from './useTagColoring';
import {
  buildAdjacency,
  GraphHighlightContext,
  NO_HIGHLIGHT,
  type GraphHighlight,
} from './highlight';
import { graph3dFailure, type Graph3DFailure } from './graph3dData';
import { pathPadding } from './pathPadding';
import { PathPanel } from './PathPanel';
import { RelationDialog } from './RelationDialog';
import { useReadOnly } from '../readOnly';
import { EmptyState } from '../sync/EmptyState';
import { useNarrowScreen } from '../../hooks/narrowScreen';

// three.js is big: only fetched when someone switches to 3D (and kept out of
// the service worker's precache, see vite.config.ts).
const Graph3D = lazy(() => import('./Graph3D'));

type GraphMode = '2d' | '3d';
const MODE_KEY = 'km.graph.mode';
const SETTINGS_OPEN_KEY = 'km.graph.settingsOpen';
export function GraphPage() {
  const { t } = useI18n();
  const [allow3d] = useState(experimental3d);
  const [mode, setModeState] = useState<GraphMode>(() =>
    allow3d && readJson(MODE_KEY) === '3d' ? '3d' : '2d',
  );
  const setMode = (m: GraphMode) => {
    setModeState(m);
    writeJson(MODE_KEY, m);
  };
  useCommandHandler(
    'km.graph.toggle3d',
    () => {
      setMode(mode === '3d' ? '2d' : '3d');
    },
    allow3d,
  );
  const tip = useCommandTooltip('km.graph.toggle3d');
  // The settings panel sits beside the 2D canvas. Read-only (phone app) has its
  // own tab for the display settings instead, so the graph view stays clean.
  const readOnly = useReadOnly();
  const [settingsOpen, setSettingsOpenState] = useState(() => readJson(SETTINGS_OPEN_KEY) === true);
  // Focus moves into the panel when the user opens it (not when it is restored
  // open on load), and back to the gear when it closes.
  const [focusPanel, setFocusPanel] = useState(false);
  const gearRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const setSettingsOpen = (open: boolean) => {
    // Only if focus was in the panel: closing it from a shortcut leaves focus alone.
    const focusWasInside =
      document.getElementById(panelId)?.contains(document.activeElement) === true;
    setSettingsOpenState(open);
    setFocusPanel(open);
    writeJson(SETTINGS_OPEN_KEY, open);
    if (!open && focusWasInside) gearRef.current?.focus();
  };
  // On a phone (narrow) the settings have their own tab instead.
  const narrow = useNarrowScreen();
  const canTune = mode === '2d' && !readOnly && !narrow;
  useCommandHandler(
    'km.graph.toggleSettings',
    () => {
      setSettingsOpen(!settingsOpen);
    },
    canTune,
  );
  const settingsTip = useCommandTooltip('km.graph.toggleSettings', { always: true });

  return (
    <div className={`graph-shell${canTune ? ' can-tune' : ''}`}>
      {canTune && (
        <button
          type="button"
          ref={gearRef}
          className="graph-settings-toggle"
          aria-label={t('cmd.graphSettings')}
          aria-pressed={settingsOpen}
          aria-controls={settingsOpen ? panelId : undefined}
          {...settingsTip}
          onClick={() => {
            setSettingsOpen(!settingsOpen);
          }}
        >
          <SettingsIcon size={16} />
        </button>
      )}
      {canTune && settingsOpen && (
        <GraphSettingsPanel
          id={panelId}
          focusOnMount={focusPanel}
          onClose={() => {
            setSettingsOpen(false);
          }}
        />
      )}
      {/* Two toggle buttons, not tabs: no tab panel or arrow keys to promise. */}
      {allow3d && (
        <div className="segmented graph-mode" role="group" aria-label={t('graph.mode')} {...tip}>
          {(['2d', '3d'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
              }}
            >
              {t(m === '2d' ? 'graph.mode2d' : 'graph.mode3d')}
            </button>
          ))}
        </div>
      )}
      {mode === '3d' ? (
        <Graph3DBoundary
          fallback={(kind) => (
            <p className="empty">
              {t(kind === 'webgl' ? 'graph3d.unsupported' : 'graph3d.loadFailed')}
            </p>
          )}
        >
          <Suspense fallback={<p className="empty">{t('graph3d.loading')}</p>}>
            <Graph3D />
          </Suspense>
        </Graph3DBoundary>
      ) : (
        <ReactFlowProvider>
          <GraphCanvas />
        </ReactFlowProvider>
      )}
    </div>
  );
}

/** Say why 3D isn't showing (no WebGL vs. anything else, e.g. the chunk didn't load). */
class Graph3DBoundary extends Component<
  { fallback: (kind: Graph3DFailure) => ReactNode; children: ReactNode },
  { failed: Graph3DFailure | null }
> {
  override state: { failed: Graph3DFailure | null } = { failed: null };
  static getDerivedStateFromError(error: unknown) {
    return { failed: graph3dFailure(error) };
  }
  override render() {
    return this.state.failed ? this.props.fallback(this.state.failed) : this.props.children;
  }
}

/** React Flow's default is Backspace alone. */
const DELETE_KEYS = ['Backspace', 'Delete'];

// Module-level so React Flow sees stable references (it warns otherwise).
const nodeTypes: NodeTypes = { circle: CircleNode };
const nodeOrigin: [number, number] = [0.5, 0.5];
/** Keep dots clear of the toolbar panel (top), minimap/controls (bottom) and labels. */
const fitViewOptions: FitViewOptions<KmFlowNode> = {
  maxZoom: 1.5,
  padding: { top: '110px', bottom: '170px', left: '60px', right: '60px' },
};
const edgeTypes: EdgeTypes = { floating: FloatingEdge, wikilink: WikilinkEdge };

/** The path being shown: kept while a note is open, so coming back still shows it. */
interface PathEnds {
  from: string;
  to: string;
}
let lastPath: PathEnds | null = null;

function GraphCanvas() {
  const graph = useGraph();
  const [nodes, setNodes, onNodesChange] = useNodesState<KmFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<KmFlowEdge>([]);
  const [pendingConnection, setPendingConnection] = useState<Connection | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const movePositions = useMovePositions();
  const createEdge = useCreateEdge();
  const { deleteLinks, error: deleteError } = useDeleteLinks();
  const updateEdge = useUpdateEdge();
  const navigate = useNavigate();
  const { t, errorText } = useI18n();
  const flow = useReactFlow<KmFlowNode, KmFlowEdge>();
  // The view this tab left the graph at (e.g. before opening a node): shown
  // again instead of a fresh fit. Read once, on mount.
  const [savedViewport] = useState(readViewport);
  // Any view change the user asked for (a zoom, a fit, a reveal, a drag) keeps the
  // auto layout's first-settle fit from overriding it. A restored view counts.
  const userMoved = useRef(savedViewport !== null);
  /** A node the view should stay on while the dots are still settling (a reveal). */
  const followId = useRef<string | null>(null);
  /** Likewise the dots of a path just asked for: fitted again once they have settled. */
  const followPath = useRef<readonly string[] | null>(null);
  /** Likewise the whole graph, after it was told to arrange itself anew. */
  const followAll = useRef(false);
  /** Are the forces still moving the dots? (Set once they are set up, below.) */
  const settling = useRef<() => boolean>(() => false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const takeView = () => {
    userMoved.current = true;
    followId.current = null;
    followPath.current = null;
    followAll.current = false;
  };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** A view chosen without the pointer (a button, a command, a reveal): kept like one moved by hand. */
  const keepView = useCallback(() => {
    // Left while the view was still gliding: React Flow has forgotten it by now.
    if (mounted.current) writeViewport(flow.getViewport());
  }, [flow]);
  const fitAll = () => {
    takeView();
    void flow.fitView(fitViewOptions).then(keepView);
  };
  const zoomIn = () => {
    takeView();
    void flow.zoomIn().then(keepView);
  };
  const zoomOut = () => {
    takeView();
    void flow.zoomOut().then(keepView);
  };
  /** The minimap was the last thing used: React Flow reports its moves like ones of ours. */
  const onMinimap = useRef(false);
  const noteMinimap = (target: EventTarget) => {
    onMinimap.current =
      target instanceof Element && target.closest('.react-flow__minimap') !== null;
    if (onMinimap.current) takeView();
  };
  useCommandHandler('km.graph.fitView', fitAll);
  useCommandHandler('km.graph.zoomIn', zoomIn);
  useCommandHandler('km.graph.zoomOut', zoomOut);
  const zoomInTip = useCommandTooltip('km.graph.zoomIn', { always: true });
  const zoomOutTip = useCommandTooltip('km.graph.zoomOut', { always: true });
  const fitTip = useCommandTooltip('km.graph.fitView', { always: true });
  // The shortest path between two notes, lit until it is closed. Worked out again when
  // the graph changes; gone while either end is (and back with an undo).
  const narrow = useNarrowScreen();
  const [pathEnds, setPathEndsState] = useState(lastPath);
  const setPathEnds = (ends: PathEnds | null) => {
    lastPath = ends;
    setPathEndsState(ends);
  };
  const names = useMemo(
    () => new Map(graph.data?.nodes.map((n) => [n.id, displayTitle(n)])),
    [graph.data],
  );
  const shownPath = useMemo(() => {
    const ids = new Set(graph.data?.nodes.map((n) => n.id));
    if (!graph.data || !pathEnds || !ids.has(pathEnds.from) || !ids.has(pathEnds.to)) return null;
    return { ...pathEnds, steps: shortestPath(graph.data.edges, pathEnds.from, pathEnds.to) };
  }, [graph.data, pathEnds]);
  const fitPath = (ids: readonly string[]) => {
    const canvas = canvasRef.current;
    const settingsPanel = canvas?.parentElement?.querySelector<HTMLElement>('.graph-settings');
    void flow
      .fitView({
        maxZoom: 1.5,
        padding: pathPadding(canvas?.clientWidth ?? 0, canvas?.clientHeight ?? 0, {
          covered: settingsPanel?.offsetWidth ?? 0,
          narrow,
        }),
        nodes: ids.map((id) => ({ id })),
        duration: 300,
      })
      .then(keepView);
  };
  // Focus goes to the path when it is asked for, not when it is shown again on coming back.
  const [pathAsked, setPathAsked] = useState(0);
  const pathWantsFocus = useRef(false);
  const showPath = (from: string, to: string) => {
    setPathEnds({ from, to });
    setPathAsked((n) => n + 1);
    pathWantsFocus.current = true;
    const steps = shortestPath(graph.data?.edges ?? [], from, to);
    if (steps === null) return;
    takeView();
    const ids = [from, ...steps.map((s) => s.nodeId)];
    fitPath(ids);
    // Already at rest: nothing to follow (a later stir must not take the view back).
    if (settling.current()) followPath.current = ids;
  };
  const pickNote = (placeholder: string, except: string | null, then: (id: string) => void) => {
    openQuickPick({
      placeholder,
      items: (graph.data?.nodes ?? [])
        .filter((n) => n.id !== except)
        .map((n) => ({
          id: n.id,
          label: fullName(n), // both names can be typed
          run: () => {
            then(n.id);
          },
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    });
  };
  const pathFrom = (from: string) => {
    const node = graph.data?.nodes.find((n) => n.id === from);
    if (!node) return;
    pickNote(t('path.pickTo', { title: displayTitle(node) }), from, (to) => {
      showPath(from, to);
    });
  };
  const nodeMenu = useNodeContextMenu({
    onFindPath: (from, to) => {
      if (to) showPath(from.id, to.id);
      else pathFrom(from.id);
    },
  });
  const edgeMenu = useEdgeContextMenu({
    onRename: (edge) => {
      setRenamingId(edge.id);
    },
    // Not removed from the canvas up front: the refetch after the delete does
    // it, and a failed delete then simply leaves the link where it was.
    onDelete: (edge) => {
      deleteLinks([edge]);
    },
    onCreateLink: (edge) => {
      setPendingConnection({
        source: edge.from.id,
        target: edge.to.id,
        sourceHandle: null,
        targetHandle: null,
      });
    },
  });
  // Read-only (phone app): look and navigate; no drag, connect, rename, delete.
  const readOnly = useReadOnly();
  // With two dots selected: between them. With one: from it. Otherwise asks for both.
  useCommandHandler(
    'km.graph.findPath',
    () => {
      const [from, to, ...rest] = nodes.filter((n) => n.selected);
      if (from && to && rest.length === 0) showPath(from.id, to.id);
      else if (from && !to) pathFrom(from.id);
      else pickNote(t('path.pickFrom'), null, pathFrom);
    },
    !readOnly && nodes.length > 1,
  );
  const settings = useGraphSettings();
  const { unlinkedRadius, linkedMinRadius, maxRadius, hubs } = settings;
  const sizes = useMemo(
    () => ({ unlinkedRadius, linkedMinRadius, maxRadius }),
    [unlinkedRadius, linkedMinRadius, maxRadius],
  );
  const tagColoring = useTagColoring(graph.data, settings);
  // [[Wikilinks]]: drawn beside the links, but not in `edges` (the forces,
  // dot sizes, hover and selection only know real links).
  const wikilinks = useWikilinks(settings.showWikilinks);
  const wikiEdges = useMemo(
    () =>
      settings.showWikilinks && wikilinks.data && graph.data
        ? toWikilinkEdges(
            wikilinks.data,
            graph.data.edges,
            new Set(graph.data.nodes.map((n) => n.id)),
          )
        : [],
    [settings.showWikilinks, wikilinks.data, graph.data],
  );
  const drawnEdges = useMemo(
    () => (wikiEdges.length === 0 ? edges : [...wikiEdges, ...edges]) /* real links on top */,
    [edges, wikiEdges],
  );

  const renameEdge = updateEdge.mutate; // stable, unlike the mutation object
  // Renaming a link: double-click it, or "Rename Link" with one link selected.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const selectedEdges = edges.filter((e) => e.selected);
  const onlySelectedEdge = selectedEdges.length === 1 ? selectedEdges[0] : undefined;
  useCommandHandler(
    'km.edge.rename',
    () => {
      if (onlySelectedEdge) setRenamingId(onlySelectedEdge.id);
    },
    onlySelectedEdge !== undefined && !readOnly,
  );
  const titleOf = (id: string) => nodes.find((n) => n.id === id)?.data.label ?? '?';

  // Dragging a link's end onto another dot (see edgeMove.ts).
  const movingEdge = useUpdateEdge();
  const movedToast = useUndoToast();
  const moveEdge: MoveEdge = (id, end, nodeId) => {
    const setEnds = (ends: { source?: string; target?: string }) => {
      setEdges((prev) => prev.map((e) => (e.id === id ? { ...e, ...ends } : e)));
    };
    const before = edges.find((e) => e.id === id);
    setEnds({ [end]: nodeId });
    movingEdge
      .mutateAsync({ id, patch: end === 'source' ? { fromId: nodeId } : { toId: nodeId } })
      .then(
        () => {
          if (!before) return;
          const name = before.data?.name ?? '';
          movedToast(t('edgeMenu.moved', { name, to: titleOf(nodeId) }), {
            move: {
              id,
              patch: end === 'source' ? { fromId: before.source } : { toId: before.target },
            },
            name,
          });
        },
        (error: unknown) => {
          // Back by hand: the refetch returns what it had, so the sync effect won't run.
          if (before) setEnds({ source: before.source, target: before.target });
          showToast(errorText(error));
        },
      );
  };

  const edgeRename = useMemo<EdgeRename>(
    () => ({
      editingId: renamingId,
      commit: (id, name) => {
        setRenamingId(null);
        const setName = (to: string) => {
          setEdges((prev) =>
            prev.map((e) =>
              e.id === id && e.data ? { ...e, label: to, data: { ...e.data, name: to } } : e,
            ),
          );
        };
        // Show the new name at once. On failure put the server's name back
        // directly: the refetch returns the same data, so the sync effect
        // wouldn't run again.
        const previous = graph.data?.edges.find((e) => e.id === id)?.name;
        setName(name);
        renameEdge(
          { id, patch: { name } },
          {
            onError: () => {
              if (previous !== undefined) setName(previous);
            },
          },
        );
      },
      cancel: () => {
        setRenamingId(null);
      },
    }),
    [renamingId, setEdges, renameEdge, graph.data],
  );

  // Dragging a dot near others nudges them out of the way (see collide.ts).
  // Origins are where every dot was when the drag began; pushed dots are
  // placed relative to them, so they settle back once the drag moves on.
  const dragOrigins = useRef<Map<string, Circle> | null>(null);
  /** Result of the latest nudge: what to save on drop (the render may lag behind). */
  const pushedNow = useRef<ReadonlyMap<string, { x: number; y: number }>>(new Map());
  const [dragging, setDragging] = useState(false);
  const circleOf = (n: KmFlowNode): Circle => ({
    x: n.position.x,
    y: n.position.y,
    r: n.data.radius,
  });
  const nudge = (dragged: readonly KmFlowNode[]) => {
    const origins = dragOrigins.current;
    if (!origins) return;
    const draggedCircles = new Map(dragged.map((n) => [n.id, circleOf(n)]));
    const pushed = pushAway(draggedCircles, origins, {
      gap: settings.pushGap,
      reach: settings.pushReach,
      softness: settings.pushSoftness,
    });
    pushedNow.current = pushed;
    setNodes((prev) =>
      prev.map((n) => {
        if (draggedCircles.has(n.id)) return n;
        const target = pushed.get(n.id) ?? origins.get(n.id);
        if (!target || (target.x === n.position.x && target.y === n.position.y)) return n;
        return { ...n, position: { x: target.x, y: target.y } };
      }),
    );
  };

  // Stable while drawing: a new value would redraw every link on every frame.
  const moveNow = useRef({ moveEdge, takeView });
  useEffect(() => {
    moveNow.current = { moveEdge, takeView };
  });
  const edgeMove = useMemo<EdgeMove | null>(
    () =>
      readOnly
        ? null
        : {
            move: (...args) => {
              moveNow.current.moveEdge(...args);
            },
            onStart: () => {
              moveNow.current.takeView();
            },
          },
    [readOnly],
  );
  // Auto layout (forces): the dots place themselves; see forceLayout.ts.
  const auto = settings.autoLayout;
  const ariaLabels = useGraphAriaLabels({ canMove: !auto && !readOnly, canDelete: !readOnly });
  const keyMoves = useKeyboardMoves({
    auto,
    save: (items) => movePositions.mutateAsync({ items }),
    onNodesChange,
    setNodes,
  });
  const forces = useForceLayout({
    enabled: auto,
    nodes,
    edges,
    settings,
    setNodes,
    remember: true,
    // At rest: back on the revealed node (it moved while settling), or
    // (the first time) the whole graph, unless the user already took the view elsewhere.
    onSettled: (first, drawn) => {
      const follow = followId.current;
      followId.current = null;
      const path = followPath.current;
      followPath.current = null;
      const all = followAll.current;
      followAll.current = false;
      if (all) {
        void flow.fitView({ ...fitViewOptions, duration: 300 }).then(keepView);
      } else if (path !== null) {
        fitPath(path);
      } else if (follow !== null) {
        void flow.fitView({ nodes: [{ id: follow }], maxZoom: 1.5, duration: 300 }).then(keepView);
      } else if (first && !userMoved.current) {
        // Nothing was seen moving: no glide either, the graph just opens fitted.
        void flow.fitView(drawn ? { ...fitViewOptions, duration: 300 } : fitViewOptions);
      }
    },
  });

  // Not in the phone app: drawing every step is what it is slow at.
  const canRearrange = auto && !readOnly;
  const rearrange = () => {
    if (dragging || nodes.length === 0) return;
    takeView();
    followAll.current = true;
    // Where they burst from. Kept, for a visit elsewhere before they rest.
    void flow.setCenter(0, 0, { zoom: flow.getZoom(), duration: 200 }).then(keepView);
    forces.rearrange();
  };
  useEffect(() => {
    if (!auto) followAll.current = false; // no rest to wait for any more
  }, [auto]);
  useCommandHandler('km.graph.rearrange', rearrange, canRearrange);
  const rearrangeTip = useCommandTooltip('km.graph.rearrange', { always: true });

  const { moving } = forces;
  useEffect(() => {
    settling.current = moving;
  }, [moving]);

  // A revealed dot moves while the forces settle: the view follows it.
  useEffect(() => {
    const id = followId.current;
    if (id === null) return;
    const n = nodes.find((node) => node.id === id);
    if (n) void flow.setCenter(n.position.x, n.position.y, { zoom: flow.getZoom() });
  }, [nodes, flow]);

  // "Reveal in Graph" from a node's menu: centre on it once it is on the canvas.
  const location = useLocation();
  const reveal = revealNodeId(location.state);
  const revealReady = reveal !== null && nodes.some((n) => n.id === reveal);
  useEffect(() => {
    if (!revealReady) return;
    userMoved.current = true;
    followPath.current = null; // this is what is looked at now
    followAll.current = false;
    followId.current = settling.current() ? reveal : null;
    void flow.fitView({ nodes: [{ id: reveal }], maxZoom: 1.5, duration: 300 }).then(keepView);
    setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === reveal })));
    void navigate(location, { replace: true, state: null }); // once
  }, [revealReady, reveal, flow, keepView, setNodes, navigate, location]);

  // React Flow owns interactive state (dragging, selection); the server is the
  // source of truth, so re-sync whenever a fresh snapshot arrives.
  // Not mid-drag: a refetch would put pushed dots back; it is applied on drop.
  useEffect(() => {
    if (!graph.data || dragging) return;
    const snapshot = graph.data;
    const ariaLabelOf = (d: KmNodeData) => t('graph.nodeLabel', { title: d.label, count: d.links });
    setNodes((prev) =>
      toFlowNodes(
        snapshot.nodes,
        snapshot.edges,
        prev,
        sizes,
        auto,
        tagColoring,
        ariaLabelOf,
        hubs,
      ),
    );
    setEdges((prev) => toFlowEdges(snapshot.edges, prev));
  }, [graph.data, dragging, setNodes, setEdges, sizes, auto, tagColoring, hubs, t]);

  const openNode = (id: string) => void navigate(`/nodes/${id}`);
  // Read-only devices (the phone) open a dot with one tap; a pan that started
  // on a dot ends in a click too, so a press that moved isn't a tap.
  const pressAt = useRef<{ x: number; y: number } | null>(null);
  const wasTap = (event: { clientX: number; clientY: number }) => {
    const at = pressAt.current;
    return at === null || Math.hypot(event.clientX - at.x, event.clientY - at.y) < 8;
  };
  // Enter on a focused dot (Tab moves through them), or with one dot selected.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    // Anything else that takes Enter itself (links, menu items, a focused edge) keeps it.
    if (
      target.closest(
        'input, textarea, select, button, a, [role="menuitem"], [contenteditable="true"], .react-flow__edge',
      )
    )
      return;
    const focused = target.closest<HTMLElement>('.react-flow__node')?.dataset.id;
    const selected = nodes.filter((n) => n.selected);
    const id = focused ?? (selected.length === 1 ? selected[0]?.id : undefined);
    if (id === undefined) return;
    event.preventDefault();
    openNode(id);
  };

  const adjacency = useMemo(() => buildAdjacency(edges), [edges]);
  const highlight = useMemo<GraphHighlight>(() => {
    const hover =
      hoveredId === null
        ? NO_HIGHLIGHT
        : { activeId: hoveredId, neighborIds: adjacency.get(hoveredId) ?? new Set<string>() };
    if (!shownPath?.steps) return hover;
    const { from, to, steps } = shownPath;
    return {
      ...hover,
      path: {
        ends: new Set([from, to]),
        nodeIds: new Set(steps.map((s) => s.nodeId)),
        edgeIds: new Set(steps.map((s) => s.edge.id)),
      },
    };
  }, [hoveredId, adjacency, shownPath]);

  const toMenuNode = (n: KmFlowNode) => ({ id: n.id, title: n.data.label });
  const selectedMenuNodes = () => nodes.filter((n) => n.selected).map(toMenuNode);
  // Only links go straight away (undo brings them back). With dots selected React
  // Flow would hand over all their links too: ask about the dots instead.
  const onBeforeDelete: OnBeforeDelete<KmFlowNode, KmFlowEdge> = ({ nodes: dots }) => {
    if (dots.length === 0) return Promise.resolve(true);
    nodeMenu.askDelete(dots.map(toMenuNode));
    return Promise.resolve(false);
  };

  const openEdgeMenu = (edge: KmFlowEdge, at: { clientX: number; clientY: number }) => {
    edgeMenu.open(
      {
        id: edge.id,
        name: edge.data?.name ?? '',
        from: { id: edge.source, title: titleOf(edge.source) },
        to: { id: edge.target, title: titleOf(edge.target) },
        wikilink: edge.type === 'wikilink',
      },
      at.clientX,
      at.clientY,
    );
  };

  // Right-click on the empty canvas.
  const [paneMenu, setPaneMenu] = useState<{ x: number; y: number } | null>(null);
  const closePaneMenu = useCallback(() => {
    setPaneMenu(null);
  }, []);
  const createNode = useCreateNode();
  const bindings = useBindings();
  const paneItems = (at: { x: number; y: number }): MenuItem[] => [
    {
      id: 'new',
      label: t('paneMenu.newNode'),
      disabled: createNode.isPending,
      onSelect: () => {
        createNode.mutate(
          { title: t('sidebar.untitled'), position: flow.screenToFlowPosition(at) },
          {
            onSuccess: (node) => void navigate(`/nodes/${node.id}`, { state: NEW_NODE_STATE }),
            onError: (error) => {
              showToast(errorText(error));
            },
          },
        );
      },
    },
    {
      id: 'fit',
      label: t('cmd.fitView'),
      keys: bindings.get('km.graph.fitView')?.[0],
      separatorBefore: true,
      onSelect: fitAll,
    },
    {
      id: 'settings',
      label: t('cmd.graphSettings'),
      onSelect: () => runCommand('km.graph.toggleSettings'),
    },
  ];

  const closeDialog = () => {
    setPendingConnection(null);
    createEdge.reset();
  };

  return (
    <div
      ref={canvasRef}
      className={`graph-page graph-main${dragging ? ' is-dragging' : ''}${
        shadingOn(settings, nodes.length) ? ' is-shaded' : ''
      }`}
      data-testid="graph-canvas"
      onKeyDown={onKeyDown}
      onPointerDownCapture={(e) => {
        pressAt.current = { x: e.clientX, y: e.clientY };
        noteMinimap(e.target);
      }}
      onWheelCapture={(e) => {
        noteMinimap(e.target);
      }}
      style={
        {
          '--node-label-size': `${String(settings.nodeLabelSize)}px`,
          '--node-label-opacity': String(settings.nodeLabelOpacity),
          '--edge-width': `${String(settings.linkWidth)}px`,
          '--edge-label-size': `${String(settings.linkLabelSize)}px`,
        } as CSSProperties
      }
    >
      {nodeMenu.element}
      {edgeMenu.element}
      {paneMenu && (
        <ContextMenu
          label={t('paneMenu.label')}
          x={paneMenu.x}
          y={paneMenu.y}
          items={paneItems(paneMenu)}
          onClose={closePaneMenu}
        />
      )}
      <GraphMarkers />
      <GraphHighlightContext value={highlight}>
        <EdgeRenameContext value={edgeRename}>
          <EdgeMoveContext value={edgeMove}>
            <ReactFlow<KmFlowNode, KmFlowEdge>
              nodes={nodes}
              edges={drawnEdges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodeMouseEnter={(_event, node) => {
                setHoveredId(node.id);
              }}
              onNodeMouseLeave={() => {
                setHoveredId(null);
              }}
              // Loose: ending on *any* handle of another node connects (the dot's own
              // grip included), so the whole dot and its label are a drop target.
              nodesDraggable={!readOnly}
              nodesConnectable={!readOnly}
              deleteKeyCode={readOnly ? null : DELETE_KEYS}
              connectionMode={ConnectionMode.Loose}
              connectionRadius={40}
              // Self-loops come from the node page; on the canvas a short drag from the
              // grip would otherwise snap back onto the same node.
              isValidConnection={(c) => c.source !== c.target}
              // Stored position = circle centre, so it doesn't drift as the radius
              // (which grows with link count) changes.
              nodeOrigin={nodeOrigin}
              connectionLineStyle={{ stroke: 'var(--graph-accent)', strokeWidth: 1.5 }}
              onNodesChange={keyMoves.onNodesChange}
              ariaLabelConfig={ariaLabels}
              onEdgesChange={onEdgesChange}
              onConnect={setPendingConnection}
              onBeforeDelete={onBeforeDelete}
              onEdgesDelete={(deleted) => {
                deleteLinks(deleted.map((e) => ({ id: e.id, name: e.data?.name ?? '' })));
              }}
              onMoveStart={(event) => {
                if (event) takeView(); // a pan or zoom by hand, not a fitView of ours
              }}
              onMoveEnd={(event, viewport) => {
                // Only views the user chose: a fit of ours is redone anyway.
                if (event || onMinimap.current) writeViewport(viewport);
              }}
              onNodeDragStart={(_event, _node, dragged) => {
                takeView();
                keyMoves.dragStarted();
                setDragging(true);
                if (auto) {
                  forces.hold(dragged);
                  return;
                }
                dragOrigins.current = new Map(nodes.map((n) => [n.id, circleOf(n)]));
                pushedNow.current = new Map();
              }}
              onNodeDrag={(_event, _node, dragged) => {
                if (auto) forces.hold(dragged);
                else nudge(dragged);
              }}
              onNodeDragStop={(_event, _node, dragged) => {
                setDragging(false);
                // Forces: the dot goes back to them; nothing is saved (see forceLayout.ts).
                if (auto) {
                  keyMoves.dragStopped([]);
                  forces.release();
                  return;
                }
                dragOrigins.current = null;
                // The dragged dots and the ones they pushed, in one request.
                const items = [
                  ...dragged.map((n) => ({ id: n.id, position: n.position })),
                  ...[...pushedNow.current].map(([id, position]) => ({ id, position })),
                ];
                pushedNow.current = new Map();
                keyMoves.dragStopped(items.map((i) => i.id));
                movePositions.mutate({ items }); // failures show in the panel below
              }}
              onNodeClick={(event, node) => {
                if (readOnly && wasTap(event)) openNode(node.id);
              }}
              onNodeDoubleClick={(_event, node) => {
                openNode(node.id);
              }}
              onEdgeDoubleClick={(_event, edge) => {
                if (!readOnly && edge.type !== 'wikilink') setRenamingId(edge.id);
              }}
              onNodeContextMenu={(event, node) => {
                event.preventDefault();
                const group = node.selected === true ? selectedMenuNodes() : [];
                nodeMenu.open(toMenuNode(node), event.clientX, event.clientY, group);
              }}
              // A box selection lies over its dots and takes their clicks.
              onSelectionContextMenu={(event, selected) => {
                event.preventDefault();
                const [first] = selected;
                if (!first) return;
                nodeMenu.open(
                  toMenuNode(first),
                  event.clientX,
                  event.clientY,
                  selected.map(toMenuNode),
                );
              }}
              onPaneContextMenu={(event) => {
                event.preventDefault();
                const id = edgeIdAt(event.currentTarget as Element, event.clientX, event.clientY);
                const edge = drawnEdges.find((e) => e.id === id);
                if (edge) openEdgeMenu(edge, event);
                else if (!readOnly) setPaneMenu({ x: event.clientX, y: event.clientY });
              }}
              onEdgeContextMenu={(event, edge) => {
                event.preventDefault();
                openEdgeMenu(edge, event);
              }}
              {...(savedViewport ? { defaultViewport: savedViewport } : { fitView: true })}
              fitViewOptions={fitViewOptions}
              minZoom={0.1}
            >
              {/* A dotted floor under the dots (the main graph only, not the local one). */}
              <Background variant={BackgroundVariant.Dots} color="var(--graph-grid)" gap={24} />
              {/* Our own buttons: translated labels and shortcut tooltips. */}
              <Controls
                showZoom={false}
                showFitView={false}
                showInteractive={false}
                aria-label={t('graph.controls')}
              >
                <ControlButton aria-label={t('cmd.zoomIn')} {...zoomInTip} onClick={zoomIn}>
                  <svg viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M5 0h2v5h5v2H7v5H5V7H0V5h5z" />
                  </svg>
                </ControlButton>
                <ControlButton aria-label={t('cmd.zoomOut')} {...zoomOutTip} onClick={zoomOut}>
                  <svg viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M0 5h12v2H0z" />
                  </svg>
                </ControlButton>
                <ControlButton aria-label={t('cmd.fitView')} {...fitTip} onClick={fitAll}>
                  <svg viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M0 0h4v1.5H1.5V4H0zm8 0h4v4h-1.5V1.5H8zM0 8h1.5v2.5H4V12H0zm10.5 0H12v4H8v-1.5h2.5z" />
                  </svg>
                </ControlButton>
                {canRearrange && (
                  <ControlButton
                    aria-label={t('cmd.rearrange')}
                    {...rearrangeTip}
                    onClick={rearrange}
                  >
                    {/* Dots flying out from the middle. */}
                    <svg viewBox="0 0 12 12" aria-hidden="true">
                      <circle cx="6" cy="6" r="1.8" />
                      <circle cx="1.5" cy="1.5" r="1.3" />
                      <circle cx="10.5" cy="1.5" r="1.3" />
                      <circle cx="1.5" cy="10.5" r="1.3" />
                      <circle cx="10.5" cy="10.5" r="1.3" />
                    </svg>
                  </ControlButton>
                )}
              </Controls>
              <MiniMap<KmFlowNode>
                pannable
                zoomable
                nodeColor={(n) => n.data.color}
                nodeBorderRadius={999}
                bgColor="var(--minimap-bg)"
                maskColor="var(--minimap-mask)"
              />
              {/* One stacked panel: separate panels overlap (and steal taps) on narrow screens. */}
              <Panel position="top-left" className="graph-panel">
                {!readOnly && <NewNodeForm />}
                {shownPath && (
                  <PathPanel
                    fromId={shownPath.from}
                    toId={shownPath.to}
                    path={shownPath.steps}
                    titleOf={(id) => names.get(id) ?? '?'}
                    asked={pathAsked}
                    claimFocus={() => {
                      const wanted = pathWantsFocus.current;
                      pathWantsFocus.current = false;
                      return wanted;
                    }}
                    onClose={() => {
                      followPath.current = null;
                      setPathEnds(null);
                    }}
                  />
                )}
                {graph.isError && <p className="error">{errorText(graph.error)}</p>}
                {movePositions.isError && (
                  <p className="error">
                    {t('graph.savePositionFailed', { error: errorText(movePositions.error) })}
                  </p>
                )}
                {updateEdge.isError && (
                  <p className="error">
                    {t('graph.renameLinkFailed', { error: errorText(updateEdge.error) })}
                  </p>
                )}
                {deleteError && (
                  <p className="error">
                    {t('graph.deleteLinkFailed', { error: errorText(deleteError) })}
                  </p>
                )}
                {graph.data?.nodes.length === 0 && (
                  <EmptyState text="graph.empty" readOnlyText="graph.emptyReadOnly" />
                )}
              </Panel>
            </ReactFlow>
          </EdgeMoveContext>
        </EdgeRenameContext>
      </GraphHighlightContext>

      {pendingConnection && (
        <RelationDialog
          sourceTitle={titleOf(pendingConnection.source)}
          targetTitle={titleOf(pendingConnection.target)}
          pending={createEdge.isPending}
          error={createEdge.isError ? errorText(createEdge.error) : null}
          onCancel={closeDialog}
          onSubmit={(name) => {
            createEdge.mutate(
              { fromId: pendingConnection.source, toId: pendingConnection.target, name },
              { onSuccess: closeDialog },
            );
          }}
        />
      )}
    </div>
  );
}

function NewNodeForm() {
  const [title, setTitle] = useState('');
  const createNode = useCreateNode();
  const syncWikilinks = useSyncWikilinks();
  const { screenToFlowPosition } = useReactFlow();
  const formRef = useRef<HTMLFormElement>(null);
  const { t, errorText } = useI18n();
  const valid = nodeTitleSchema.safeParse(title).success;

  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    if (!valid) return;
    // Drop the new node in the middle of the visible canvas.
    const canvas = formRef.current?.closest('.react-flow')?.getBoundingClientRect();
    const position = canvas
      ? screenToFlowPosition({
          x: canvas.left + canvas.width / 2,
          y: canvas.top + canvas.height / 2,
        })
      : null;
    // A promise, not mutate's onSuccess: linking must happen even if the form unmounts first.
    createNode
      .mutateAsync({ title, position })
      .then(async (node) => {
        setTitle('');
        // Its title is final already: link its mentions in other nodes.
        await syncWikilinks(node.id, true);
      })
      .catch((error: unknown) => {
        console.error('Adding the node failed', error); // the form shows createNode.error
      });
  };

  return (
    <form ref={formRef} className="toolbar" onSubmit={submit} aria-label={t('graph.newNodeForm')}>
      <input
        aria-label={t('graph.newNodeTitle')}
        placeholder={t('graph.newNodePlaceholder')}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
        }}
      />
      <button type="submit" disabled={!valid || createNode.isPending}>
        {t('graph.addNode')}
      </button>
      {createNode.isError && <span className="error">{errorText(createNode.error)}</span>}
    </form>
  );
}
