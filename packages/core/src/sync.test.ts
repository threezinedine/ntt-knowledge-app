import { describe, expect, it } from 'vitest';
import {
  hubIsNewer,
  hubUrlSchema,
  normalizeHubUrl,
  syncState,
  type HubVersion,
  type SyncStatus,
} from './sync.js';

const v = (version: number, hash = `h${String(version)}`): HubVersion => ({
  version,
  hash,
  createdAt: 0,
  deviceName: 'PC',
});

const linked = (over: Partial<Extract<SyncStatus, { connected: true }>>): SyncStatus => ({
  connected: true,
  hubUrl: 'http://hub',
  deviceName: 'PC',
  synced: v(1),
  localChanged: false,
  problem: null,
  hub: v(1),
  ...over,
});

describe('syncState', () => {
  it.each([
    ['off', { connected: false, suggestedName: 'x' }],
    ['upToDate', linked({})],
    ['changes', linked({ localChanged: true })],
    ['behind', linked({ hub: v(2) })],
    ['diverged', linked({ hub: v(2), localChanged: true })],
    ['offline', linked({ problem: 'HUB_UNREACHABLE', hub: null })],
    ['error', linked({ problem: 'HUB_DENIED', hub: null })],
    ['upToDate', linked({ synced: null, hub: null })], // empty hub, empty device
    ['changes', linked({ synced: null, hub: null, localChanged: true })],
    ['behind', linked({ synced: null, hub: v(3) })], // a new device: pull first
  ] as const)('%s', (state, status) => {
    expect(syncState(status)).toBe(state);
  });

  it('a hub version with the same content is not newer', () => {
    expect(hubIsNewer(linked({ hub: v(2, 'h1') }))).toBe(false);
  });

  it('offline knows nothing newer', () => {
    expect(hubIsNewer(linked({ problem: 'HUB_UNREACHABLE', hub: v(5) }))).toBe(false);
  });
});

describe('normalizeHubUrl', () => {
  it.each([
    ['km-pc.tail1234.ts.net', 'https://km-pc.tail1234.ts.net'],
    ['  KM-PC.tail1234.ts.net/ ', 'https://KM-PC.tail1234.ts.net/'],
    ['100.101.102.103', 'http://100.101.102.103:4317'],
    ['100.101.102.103:8080', 'http://100.101.102.103:8080'],
    ['100.101.102.103/km', 'http://100.101.102.103:4317/km'],
    ['https://km-pc.tail1234.ts.net', 'https://km-pc.tail1234.ts.net'],
    ['http://192.168.1.20:4317', 'http://192.168.1.20:4317'],
  ])('%s → %s', (input, url) => {
    expect(normalizeHubUrl(input)).toEqual({ ok: true, url });
  });

  it.each(['', '   ', 'my-pc', 'my-pc:4317', 'example.com', '300.1.1.1', 'ts.net'])(
    'asks for a scheme: %j',
    (input) => {
      expect(normalizeHubUrl(input)).toEqual({ ok: false });
    },
  );

  it('its results pass the hub address schema', () => {
    for (const input of ['km-pc.tail1234.ts.net', '100.101.102.103']) {
      const result = normalizeHubUrl(input);
      expect(result.ok && hubUrlSchema.safeParse(result.url).success).toBe(true);
    }
  });
});
