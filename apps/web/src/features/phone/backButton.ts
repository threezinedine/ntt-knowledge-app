import { canGoBack } from '../node/navState';
import { isNativeApp } from '../readOnly';

interface NativeBridge {
  addListener?: (plugin: string, event: string, callback: () => void) => unknown;
  nativePromise?: (plugin: string, method: string, options: object) => Promise<unknown>;
}

/**
 * Android's Back (button or gesture) in the phone app: closes what is open on
 * top, else goes back in the app, else leaves it (still running). Goes through
 * the native App plugin (@capacitor/app, in apps/mobile), called on the bridge
 * Capacitor injects, like tailscale.ts.
 */
export function startBackButton(): void {
  const bridge = (window as { Capacitor?: NativeBridge }).Capacitor;
  if (!isNativeApp() || !bridge?.addListener) return;
  bridge.addListener('App', 'backButton', () => {
    if (closeTopmost()) return;
    if (canGoBack()) window.history.back();
    else void bridge.nativePromise?.('App', 'minimizeApp', {}).catch(() => undefined);
  });
}

/** Closes the menu, palette or dialog on top the way Escape would. False when none is open. */
function closeTopmost(): boolean {
  const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (dialog) {
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    return true;
  }
  const overlay = document.querySelector('.context-menu, .quick-input');
  if (!overlay) return false;
  const focused = document.activeElement;
  // The palette listens on its input, also after a tap elsewhere took the focus away.
  const target =
    focused && overlay.contains(focused) ? focused : (overlay.querySelector('input') ?? overlay);
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
  return true;
}
