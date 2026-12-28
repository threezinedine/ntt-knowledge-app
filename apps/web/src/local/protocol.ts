/**
 * Messages between the page and the engine Worker (local/worker.ts), which
 * keeps this device's copy of the graph.
 */
export type Storage =
  /** A database file in this site's private file system (OPFS): it survives reloads. */
  | 'file'
  /** Only in memory: OPFS isn't available here (e.g. a private window). Gone on reload. */
  | 'memory'
  /** The file is held by another tab of this app. */
  | 'busy'
  /** The database couldn't be opened at all (see the console). */
  | 'failed';

export interface FetchInit {
  method: string;
  headers: Record<string, string>;
  body: string | null;
  /** No answer within this: the hub counts as unreachable. */
  timeoutMs: number;
}

export interface FetchResult {
  ok: boolean;
  status: number;
  text: string;
  /** Set when there was no HTTP answer at all. */
  error?: string;
}

export type ToWorker =
  | { type: 'init'; readOnly: boolean; suggestedName: string }
  | { type: 'request'; id: number; method: string; path: string; body: unknown }
  | { type: 'export'; id: number }
  | { type: 'import'; id: number; bytes: Uint8Array }
  | { type: 'markdown'; id: number }
  | { type: 'close'; id: number }
  | { type: 'fetchResult'; id: number; result: FetchResult };

export type FromWorker =
  | { type: 'ready'; storage: Storage; error?: string }
  | { type: 'closed'; id: number }
  | { type: 'response'; id: number; status: number; body: unknown }
  | { type: 'exported'; id: number; bytes?: Uint8Array; error?: string }
  | { type: 'imported'; id: number; error?: string }
  | {
      type: 'markdownFiles';
      id: number;
      files: { name: string; content: string }[];
      error?: string;
    }
  /** The Worker asks the page to fetch (the phone app's native HTTP lives there). */
  | { type: 'fetch'; id: number; url: string; init: FetchInit }
  /** Data changed (a write went through): the page mirrors it to a file on disk. */
  | { type: 'changed' };

/**
 * The answer the Worker sends when handling `msg` threw: every call gets one,
 * so the page never waits forever. Null for messages that expect no answer.
 */
export function failureReply(msg: ToWorker, error: string): FromWorker | null {
  switch (msg.type) {
    case 'request':
      return {
        type: 'response',
        id: msg.id,
        status: 500,
        body: { error: { code: 'INTERNAL_ERROR', message: error } },
      };
    case 'export':
      return { type: 'exported', id: msg.id, error };
    case 'import':
      return { type: 'imported', id: msg.id, error };
    case 'markdown':
      return { type: 'markdownFiles', id: msg.id, files: [], error };
    case 'close':
      return { type: 'closed', id: msg.id };
    case 'init':
    case 'fetchResult':
      return null;
  }
}
