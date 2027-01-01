import {
  aiReviewAnswerSchema,
  aiReviewListSchema,
  HUB_APP,
  SNAPSHOT_FORMAT,
  type AiReviewAnswer,
  type AiReviewList,
  type ApiErrorBody,
  type ApiErrorReason,
  type HubConfig,
  type HubHead,
  type HubLatest,
  type HubPushInput,
  type HubVersion,
  type HubVersionInfo,
  type HubVersionList,
} from '@km/core';
import { AppError, ConflictError } from '../errors.js';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const HEAD_TIMEOUT_MS = 5_000;
const TRANSFER_TIMEOUT_MS = 120_000;
/** An AI thinks for minutes at worst; the hub gives up after four. */
const AI_TIMEOUT_MS = 270_000;

/**
 * Talks to the hub from this device's engine. The hub has no sign-in (it is
 * reached over the owner's Tailscale network), so requests carry no
 * credentials. Every failure becomes an AppError the web app can show, as a
 * 502 with a reason: HUB_UNREACHABLE (no answer), HUB_NOT_ENABLED (not a
 * Knowledge Manager hub), HUB_INCOMPATIBLE (another snapshot format),
 * HUB_HOST_REFUSED (its host guard), HUB_FUNNEL (reached through Tailscale
 * Funnel), HUB_VERSION_GONE (a version it no longer keeps), HUB_ERROR (the
 * hub's own server error), HUB_DENIED (an older hub
 * that still asks for sign-in). Never a 401: that would look like the device's own failure.
 */
export class HubClient {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: FetchLike,
  ) {}

  async head(): Promise<HubVersion | null> {
    const answer = await this.call<Partial<HubHead>>(
      'GET',
      '/api/hub/head',
      undefined,
      HEAD_TIMEOUT_MS,
    );
    this.checkIdentity(answer);
    return answer.head ?? null;
  }

  /** Raw: the snapshot is checked by the caller. */
  latest(): Promise<HubLatest> {
    return this.call<HubLatest>('GET', '/api/hub/latest', undefined, TRANSFER_TIMEOUT_MS);
  }

  /** The hub's level table (public: it holds no data). */
  async config(): Promise<HubConfig> {
    const answer = await this.call<Partial<HubConfig>>(
      'GET',
      '/api/hub/config',
      undefined,
      HEAD_TIMEOUT_MS,
    );
    this.checkIdentity(answer);
    return answer as HubConfig;
  }

  push(input: HubPushInput): Promise<HubVersion> {
    return this.call<HubVersion>('POST', '/api/hub/versions', input, TRANSFER_TIMEOUT_MS);
  }

  /** The hub's kept versions, newest first. */
  async versions(): Promise<HubVersionInfo[]> {
    const answer = await this.call<Partial<HubVersionList> | null>(
      'GET',
      '/api/hub/versions',
      undefined,
      HEAD_TIMEOUT_MS,
    );
    if (!Array.isArray(answer?.versions)) {
      throw hubError('HUB_NOT_ENABLED', 'The hub sent no version list');
    }
    return answer.versions;
  }

  /** The AI's reviews of every note, or of one; null from a hub too old to have any. */
  async aiReviews(nodeId?: string): Promise<AiReviewList | null> {
    const query = nodeId === undefined ? '' : `?nodeId=${nodeId}`;
    let answer: unknown;
    try {
      answer = await this.call<unknown>(
        'GET',
        `/api/hub/ai-reviews${query}`,
        undefined,
        HEAD_TIMEOUT_MS,
      );
    } catch (error) {
      // Only a 404 is an old hub; a proxy answers for a stopped one with a 5xx.
      const details = error instanceof AppError ? error.details : undefined;
      if ((details as { status?: number } | undefined)?.status === 404) return null;
      throw error;
    }
    const list = aiReviewListSchema.safeParse(answer);
    if (!list.success) throw hubError('HUB_INCOMPATIBLE', 'The hub sent unreadable reviews');
    return list.data;
  }

  /** Has the hub's AI review one note now; the answer comes when it is done. */
  async askAiReview(nodeId: string): Promise<AiReviewAnswer> {
    const answer = aiReviewAnswerSchema.safeParse(
      await this.call<unknown>('POST', '/api/hub/ai-reviews', { nodeId }, AI_TIMEOUT_MS),
    );
    if (!answer.success) throw hubError('HUB_INCOMPATIBLE', 'The hub sent an unreadable review');
    return answer.data;
  }

  /** Raw: one kept version's snapshot, checked by the caller (against the list's hash). */
  version(n: number): Promise<unknown> {
    return this.call<unknown>(
      'GET',
      `/api/hub/versions/${String(n)}`,
      undefined,
      TRANSFER_TIMEOUT_MS,
    );
  }

  /** Something answered with JSON: is it a hub this version can sync with? */
  private checkIdentity(answer: { app?: unknown; snapshotFormat?: unknown } | null): void {
    if (answer?.app !== HUB_APP) {
      throw hubError('HUB_NOT_ENABLED', `No Knowledge Manager hub at ${this.baseUrl}`);
    }
    if (answer.snapshotFormat !== SNAPSHOT_FORMAT) {
      throw hubError(
        'HUB_INCOMPATIBLE',
        `The hub uses ${String(answer.snapshotFormat)}; this version reads ${SNAPSHOT_FORMAT}`,
      );
    }
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    timeoutMs: number,
  ): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    // The hub refuses writes that aren't JSON (a cross-site form can't send it).
    if (body !== undefined) headers['content-type'] = 'application/json';
    let res: Response;
    let text: string;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? null : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await res.text();
    } catch (error) {
      throw hubError('HUB_UNREACHABLE', `Can't reach the hub at ${this.baseUrl}`, error);
    }
    if (res.ok) {
      try {
        return JSON.parse(text) as T;
      } catch {
        throw hubError('HUB_NOT_ENABLED', 'The hub sent something that is not JSON');
      }
    }
    throw this.failure(res.status, parseBody(text));
  }

  private failure(status: number, body: ApiErrorBody['error'] | undefined): AppError {
    const reason = body?.reason;
    if (status === 409 && reason === 'SYNC_BEHIND') {
      return new ConflictError(
        'SYNC_BEHIND',
        body?.message ?? 'The hub has a newer version',
        body?.details,
      );
    }
    if (reason === 'HUB_EMPTY') return new ConflictError('HUB_EMPTY', 'The hub has no version yet');
    if (reason === 'HUB_INCOMPATIBLE') return hubError(reason, body?.message ?? 'Incompatible hub');
    if (status === 404 && reason === 'HUB_VERSION_GONE') {
      return hubError(reason, body?.message ?? 'The hub no longer keeps that version');
    }
    // Only a hub from before Tailscale asks for sign-in.
    if (status === 401) return hubError('HUB_DENIED', 'The hub asks for sign-in: update it');
    if (body?.code === 'FORBIDDEN_HOST') {
      return hubError('HUB_HOST_REFUSED', 'The hub refused its own address (KM_ALLOWED_HOSTS)');
    }
    // Reached through Tailscale Funnel (this device isn't on the tailnet).
    if (reason === 'HUB_FUNNEL') return hubError(reason, body?.message ?? 'Through Funnel');
    if (status === 403) {
      return new AppError(502, 'BAD_GATEWAY', `The hub answered 403: ${body?.message ?? ''}`);
    }
    // A missing route: not a Knowledge Manager hub (or an older one).
    if (status === 404 || body === undefined) {
      return hubError(
        'HUB_NOT_ENABLED',
        `No hub at ${this.baseUrl} (HTTP ${String(status)})`,
        undefined,
        { status },
      );
    }
    // A hub's own error body on a server failure: it is a hub, with trouble.
    if (status >= 500) {
      return hubError('HUB_ERROR', `The hub answered ${String(status)}: ${body.message}`);
    }
    return new AppError(502, 'BAD_GATEWAY', `The hub answered ${String(status)}: ${body.message}`);
  }
}

/** A failure on the hub's side: always 502 with a reason (never a 401 or 404 of the device's own). */
export function hubError(
  reason: ApiErrorReason,
  message: string,
  cause?: unknown,
  details?: unknown,
): AppError {
  const error = new AppError(502, 'BAD_GATEWAY', message, details, reason);
  if (cause !== undefined) error.cause = cause;
  return error;
}

function parseBody(text: string): ApiErrorBody['error'] | undefined {
  try {
    const json = JSON.parse(text) as Partial<ApiErrorBody> | null;
    return typeof json?.error?.code === 'string' ? json.error : undefined;
  } catch {
    return undefined;
  }
}
