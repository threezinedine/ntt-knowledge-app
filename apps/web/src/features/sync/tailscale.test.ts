import { afterEach, describe, expect, it, vi } from 'vitest';
import { openTailscale } from './tailscale';

/** A phone where only the urls `opens` accepts lead anywhere. */
function phone(opens: (url: string) => boolean) {
  const asked: string[] = [];
  vi.stubGlobal('window', {
    Capacitor: {
      nativePromise: (_plugin: string, _method: string, { url }: { url: string }) => {
        asked.push(url);
        return Promise.resolve({ completed: opens(url) });
      },
    },
  });
  return asked;
}
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('openTailscale', () => {
  it('opens the app when it is installed', async () => {
    const asked = phone(() => true);
    expect(await openTailscale()).toBe(true);
    expect(asked).toEqual(['com.tailscale.ipn']);
  });

  it('falls back to the app store, then to its web page', async () => {
    const asked = phone((url) => url.startsWith('https:'));
    expect(await openTailscale()).toBe(true);
    expect(asked).toHaveLength(3);
    expect(asked[1]).toBe('market://details?id=com.tailscale.ipn');
  });

  it('says so when nothing opens, or there is no bridge or plugin', async () => {
    phone(() => false);
    expect(await openTailscale()).toBe(false);
    vi.stubGlobal('window', {
      Capacitor: { nativePromise: () => Promise.reject(new Error('not implemented')) },
    });
    expect(await openTailscale()).toBe(false);
    vi.stubGlobal('window', {});
    expect(await openTailscale()).toBe(false);
  });
});
