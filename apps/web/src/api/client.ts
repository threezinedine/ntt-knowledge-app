import type {
  RestoreInput,
  ApiErrorBody,
  AiReviewAnswer,
  DeviceAiReviews,
  CreateEdgeInput,
  CreateNodeInput,
  CreateTagInput,
  CreateWhySessionInput,
  Edge,
  ExpSnapshot,
  LearningStats,
  NodeExp,
  NodeSearchHit,
  ReviewAnswerInput,
  ReviewToday,
  GraphNode,
  GraphSnapshot,
  LocalGraph,
  NodePositionsInput,
  NodeEdges,
  HubConfig,
  HubVersionList,
  SyncConnectInput,
  SyncExportInput,
  SyncExportResult,
  SyncProbeResult,
  SyncStatus,
  Tag,
  TaggableKind,
  UpdateEdgeInput,
  UpdateNodeInput,
  UpdateTagInput,
  UpdateWhySessionInput,
  WhySession,
  WikilinkPair,
  WikilinkSyncInput,
  WikilinkSyncResult,
} from '@km/core';
import { engineRequest } from '../local/engine';

export class ApiError extends Error {
  readonly status: number;
  readonly body: ApiErrorBody | undefined;

  constructor(status: number, body: ApiErrorBody | undefined) {
    super(body?.error.message ?? `Request failed with status ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/** The request never got an answer (the engine failed to start, ...). */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super(errorMessage(cause), { cause });
    this.name = 'NetworkError';
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Every request is answered on this device, by the engine Worker holding its
 * copy of the graph (local/engine.ts). Only sync, inside the engine, talks to
 * the server.
 */
async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  let res: { status: number; body: unknown };
  try {
    res = await engineRequest(method, path, body);
  } catch (error) {
    throw new NetworkError(error);
  }
  if (res.status >= 400) {
    throw new ApiError(res.status, isErrorBody(res.body) ? res.body : undefined);
  }
  return res.body as T;
}

const isErrorBody = (value: unknown): value is ApiErrorBody =>
  typeof (value as Partial<ApiErrorBody> | null)?.error?.code === 'string';

const qs = (params: Record<string, string | undefined>): string => {
  const entries = Object.entries(params).filter((e): e is [string, string] => Boolean(e[1]));
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : '';
};

export const api = {
  nodes: {
    list: () => request<GraphNode[]>('GET', '/nodes'),
    /** Notes with every word of `q` in the title or the text. */
    search: (q: string) => request<NodeSearchHit[]>('GET', `/nodes/search${qs({ q })}`),
    get: (id: string) => request<GraphNode>('GET', `/nodes/${id}`),
    create: (input: CreateNodeInput) => request<GraphNode>('POST', '/nodes', input),
    update: (id: string, patch: UpdateNodeInput) =>
      request<GraphNode>('PATCH', `/nodes/${id}`, patch),
    /** Several in one transaction; ones already gone are skipped. */
    remove: (ids: string[]) => request<undefined>('POST', '/nodes/delete', { ids }),
    edges: (id: string) => request<NodeEdges>('GET', `/nodes/${id}/edges`),
    /** The node's neighbourhood within `depth` links, both ways (link check). */
    localGraph: (id: string, depth: number) =>
      request<LocalGraph>('GET', `/nodes/${id}/local-graph${qs({ depth: String(depth) })}`),
    /** Several canvas moves in one transaction (a drag and what it pushed). */
    movePositions: (input: NodePositionsInput) =>
      request<undefined>('PATCH', '/nodes/positions', input),
    /** Brings [[wikilinks]] in step after a node was created, renamed or edited. */
    syncWikilinks: (id: string, input: WikilinkSyncInput) =>
      request<WikilinkSyncResult>('POST', `/nodes/${id}/wikilinks`, input),
  },
  /** Every wikilink between two nodes (drawn on the graph). */
  wikilinks: () => request<WikilinkPair[]>('GET', '/wikilinks'),
  /** Renames whose links didn't follow yet (the tab was closed first): at start-up. */
  syncPendingWikilinks: () => request<WikilinkSyncResult>('POST', '/wikilinks/pending'),
  edges: {
    create: (input: CreateEdgeInput) => request<Edge>('POST', '/edges', input),
    update: (id: string, patch: UpdateEdgeInput) => request<Edge>('PATCH', `/edges/${id}`, patch),
    /** Several in one transaction; ones already gone are skipped. */
    remove: (ids: string[]) => request<undefined>('POST', '/edges/delete', { ids }),
  },
  /** Undo of deletes. */
  restore: (input: RestoreInput) => request<undefined>('POST', '/restore', input),
  graph: () => request<GraphSnapshot>('GET', '/graph'),
  relations: () => request<string[]>('GET', '/relations'),
  tags: {
    list: () => request<Tag[]>('GET', '/tags'),
    create: (input: CreateTagInput) => request<Tag>('POST', '/tags', input),
    update: (id: string, patch: UpdateTagInput) => request<Tag>('PATCH', `/tags/${id}`, patch),
    remove: (id: string) => request<undefined>('DELETE', `/tags/${id}`),
    /** Idempotent; resolves to the updated node. */
    attach: (kind: TaggableKind, ownerId: string, tagId: string) =>
      request<GraphNode>('PUT', `/${kind}/${ownerId}/tags/${tagId}`),
    detach: (kind: TaggableKind, ownerId: string, tagId: string) =>
      request<GraphNode>('DELETE', `/${kind}/${ownerId}/tags/${tagId}`),
  },
  /** 5 Whys critique sessions of a node, newest first. */
  whys: {
    list: (nodeId: string) => request<WhySession[]>('GET', `/nodes/${nodeId}/whys`),
    create: (nodeId: string, input: CreateWhySessionInput) =>
      request<WhySession>('POST', `/nodes/${nodeId}/whys`, input),
    update: (id: string, patch: UpdateWhySessionInput) =>
      request<WhySession>('PATCH', `/whys/${id}`, patch),
    remove: (id: string) => request<undefined>('DELETE', `/whys/${id}`),
  },
  /** EXP and level per tag (field); read-only. */
  exp: () => request<ExpSnapshot>('GET', '/exp'),
  /** Each node's own EXP (and tags), for the graph's tag colours. */
  nodeExp: () => request<NodeExp[]>('GET', '/exp/nodes'),
  /** New notes and level-ups per week, neglected fields. */
  stats: () => request<LearningStats>('GET', '/stats'),
  /** Spaced repetition: today's cards, and answering one. */
  review: {
    today: () => request<ReviewToday>('GET', '/review'),
    answer: (input: ReviewAnswerInput) => request<undefined>('POST', '/review/answer', input),
  },
  /** What the hub's AI said about the notes (or one of them). */
  aiReviews: (nodeId?: string) => request<DeviceAiReviews>('GET', `/ai-reviews${qs({ nodeId })}`),
  /** Asks it to review one note now; answers when it is done. */
  askAiReview: (nodeId: string) => request<AiReviewAnswer>('POST', '/ai-reviews', { nodeId }),
  /** This device's sync with a hub (the hub itself is another server). */
  sync: {
    status: () => request<SyncStatus>('GET', '/sync/status'),
    connect: (input: SyncConnectInput) => request<SyncStatus>('POST', '/sync/connect', input),
    push: (force: boolean) => request<SyncStatus>('POST', '/sync/push', { force }),
    pull: (force: boolean) => request<SyncStatus>('POST', '/sync/pull', { force }),
    disconnect: () => request<undefined>('DELETE', '/sync'),
    /** Sends this device's copy to another hub; the link stays as it is. */
    exportTo: (input: SyncExportInput) => request<SyncExportResult>('POST', '/sync/export', input),
    /** The hub's kept versions, newest first. */
    versions: () => request<HubVersionList>('GET', '/sync/versions'),
    /** Replaces this device's data with an older hub version (desktop only). */
    restore: (version: number, force: boolean) =>
      request<SyncStatus>('POST', '/sync/restore', { version, force }),
    /** Is there a hub at this address? Saves nothing. */
    probe: (hubUrl: string) => request<SyncProbeResult>('GET', `/sync/probe${qs({ hubUrl })}`),
  },
};

/**
 * The address the hub's operator wants browsers to use (KM_PUBLIC_URL), asked
 * of the server this page came from; null when unset or unreachable. Used on
 * an insecure address, before the engine starts.
 */
export async function hubPublicUrl(): Promise<string | null> {
  try {
    const res = await fetch('/api/hub/config', { headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    const config = (await res.json()) as Partial<HubConfig>;
    return typeof config.publicUrl === 'string' && /^https?:\/\//.test(config.publicUrl)
      ? config.publicUrl
      : null;
  } catch {
    return null;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
