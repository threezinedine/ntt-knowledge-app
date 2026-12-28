/**
 * Should start-up stop at the "this address isn't secure" card? A browser on
 * plain http from another machine (not localhost) is no secure context, so
 * it has no private file system: the data would vanish on close. The phone
 * app is exempt (its WebView page is always secure), and so is a user who
 * already chose to continue in this tab.
 */
export function showInsecureCard(env: {
  isSecureContext: boolean;
  native: boolean;
  dismissed: boolean;
}): boolean {
  return !env.isSecureContext && !env.native && !env.dismissed;
}

const DISMISSED_KEY = 'km.insecureContinue';

/** Whether "Continue without saving" was chosen in this tab (survives reloads). */
export function insecureDismissed(): boolean {
  try {
    return sessionStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissInsecure(): void {
  try {
    sessionStorage.setItem(DISMISSED_KEY, '1');
  } catch {
    // Asked again after a reload: no worse than that.
  }
}
