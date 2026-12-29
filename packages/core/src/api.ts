import type { Edge } from './schemas/edge.js';
import type { NodeSummary } from './schemas/node.js';

/** Everything the graph canvas needs in one round-trip. */
export interface GraphSnapshot {
  nodes: NodeSummary[];
  edges: Edge[];
}

export const API_ERROR_CODES = [
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'CONFLICT',
  'FORBIDDEN_HOST',
  'FORBIDDEN',
  'UNSUPPORTED_MEDIA_TYPE',
  'PAYLOAD_TOO_LARGE',
  'BAD_REQUEST',
  'BAD_GATEWAY',
  'INTERNAL_ERROR',
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/**
 * Finer-grained, stable cause for errors whose code alone is too vague to show
 * a user. Clients translate it; `message` stays English (logs, curl).
 * Listed at runtime so a test can check every one has a translation.
 */
export const API_ERROR_REASONS = [
  'EDGE_EXISTS',
  'TAG_NAME_TAKEN',
  'TAG_HAS_CHILDREN',
  'TAG_CYCLE',
  'TAG_LIMIT_REACHED',
  'READ_ONLY',
  /** Sync: the hub has a version this device hasn't pulled (push with force to overwrite). */
  'SYNC_BEHIND',
  /** Sync: this device has changes the hub doesn't (pull with force to overwrite). */
  'SYNC_LOCAL_CHANGES',
  'SYNC_NOT_CONNECTED',
  'HUB_UNREACHABLE',
  /** The hub asks for sign-in (an older hub, from before Tailscale): update it. */
  'HUB_DENIED',
  /** That address isn't a Knowledge Manager hub (or an older one). */
  'HUB_NOT_ENABLED',
  /** The hub's snapshot is in a format this version can't read: update the app. */
  'HUB_INCOMPATIBLE',
  'HUB_EMPTY',
  /** That version isn't in the hub's history any more (dropped as an old one). */
  'HUB_VERSION_GONE',
  'EXPORT_EMPTY',
  'EXPORT_SAME_HUB',
  /** The hub refused this address in the Host header (its KM_ALLOWED_HOSTS). */
  'HUB_HOST_REFUSED',
  /** The request reached the hub through Tailscale Funnel, which it refuses: turn Tailscale on. */
  'HUB_FUNNEL',
  /** The hub answered with an error of its own (see its log). */
  'HUB_ERROR',
  /** The app: an edit on this page couldn't be saved, so it would be left out (or lost). */
  'EDIT_NOT_SAVED',
] as const;
export type ApiErrorReason = (typeof API_ERROR_REASONS)[number];

/** Shape of every non-2xx JSON response body. */
export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    reason?: ApiErrorReason;
    message: string;
    details?: unknown;
  };
}
