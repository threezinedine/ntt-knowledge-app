import { useSyncExternalStore } from 'react';
import { isNativeApp } from './features/readOnly';

/**
 * The service worker (built by vite-plugin-pwa): keeps the app's files on this
 * device, so it opens offline. It also means the page that opens after an
 * update is still the old one, from before the new files were fetched: once
 * they are here, the app offers a reload (features/local/UpdateNotice.tsx).
 *
 * The phone app has its files in the APK and needs none of this; one left by
 * an earlier version would show that version's files, so it is removed.
 */
let updated = false;
const listeners = new Set<() => void>();

export const useUpdateReady = (): boolean =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => updated,
  );

const CHECK_EVERY_MS = 60 * 60_000;

export function startServiceWorker(): void {
  // Missing outside a secure context (plain http).
  const workers = (navigator as { serviceWorker?: ServiceWorkerContainer }).serviceWorker;
  if (!workers || !import.meta.env.PROD) return;
  if (isNativeApp()) {
    void removeServiceWorker(workers).catch(() => undefined);
    return;
  }
  // Without one now, the first to take over is the install, not an update.
  let hadOne = workers.controller !== null;
  workers.addEventListener('controllerchange', () => {
    if (!hadOne) {
      hadOne = true;
      return;
    }
    updated = true;
    for (const l of listeners) l();
  });
  workers.register('/sw.js').then(
    (registration) => {
      // A tab left open for days: ask when it is looked at again.
      let checkedAt = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (Date.now() - checkedAt < CHECK_EVERY_MS) return;
        checkedAt = Date.now();
        void registration.update().catch(() => undefined); // offline
      });
    },
    () => undefined, // blocked or offline: the app works without it
  );
}

async function removeServiceWorker(workers: ServiceWorkerContainer): Promise<void> {
  for (const registration of await workers.getRegistrations()) await registration.unregister();
  for (const name of await caches.keys()) await caches.delete(name);
}
