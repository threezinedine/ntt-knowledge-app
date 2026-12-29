const TAILSCALE = 'com.tailscale.ipn';

interface NativeBridge {
  nativePromise?: (plugin: string, method: string, options: object) => Promise<unknown>;
}

/**
 * Opens the Tailscale app, or its page in the app store when it isn't
 * installed. Phone app only: goes through the native AppLauncher plugin
 * (@capacitor/app-launcher, in apps/mobile), called on the bridge Capacitor
 * injects, so the web app needs no dependency. Android lets the app see
 * Tailscale because AndroidManifest.xml names it under <queries>. False when
 * nothing could be opened.
 */
export async function openTailscale(): Promise<boolean> {
  const bridge = (window as { Capacitor?: NativeBridge }).Capacitor;
  for (const url of [
    TAILSCALE,
    `market://details?id=${TAILSCALE}`,
    `https://play.google.com/store/apps/details?id=${TAILSCALE}`,
  ]) {
    try {
      const result = await bridge?.nativePromise?.('AppLauncher', 'openUrl', { url });
      if ((result as { completed?: unknown } | undefined)?.completed === true) return true;
    } catch {
      // This one can't be opened: try the next.
    }
  }
  return false;
}
