import type { HubVersionInfo } from '@km/core';
import { describe, expect, it } from 'vitest';
import { newestVersion } from './syncService.js';

const v = (version: number): HubVersionInfo => ({
  version,
  hash: `h${String(version)}`,
  createdAt: 1_767_225_600_000,
  deviceName: 'test',
  sizeBytes: 1,
});

describe('newestVersion', () => {
  it('picks the highest number whatever the order (restore relies on it)', () => {
    expect(newestVersion([v(3), v(5), v(4)])?.version).toBe(5);
    expect(newestVersion([v(5), v(4), v(3)])?.version).toBe(5);
    expect(newestVersion([v(3), v(4), v(5)])?.version).toBe(5);
  });

  it('is undefined for an empty list', () => {
    expect(newestVersion([])).toBeUndefined();
  });
});
