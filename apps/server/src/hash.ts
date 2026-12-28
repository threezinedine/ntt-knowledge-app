import { createHash } from 'node:crypto';
import { canonicalSnapshotJson, snapshotHash } from '@km/engine';
import type { Snapshot } from '@km/core';

/** node:crypto's SHA-256: the same hex as the engine's pure-JS one, much faster on big snapshots. */
export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** A snapshot's canonical JSON and its hash, hashed with node:crypto. */
export function hashSnapshot(snapshot: Snapshot): { json: string; hash: string } {
  const json = canonicalSnapshotJson(snapshot);
  return { json, hash: snapshotHash(json, sha256) };
}
