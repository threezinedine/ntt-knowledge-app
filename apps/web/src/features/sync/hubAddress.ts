/**
 * Why a browser page can't reach a hub address, or null when it can (or it's
 * the phone app, whose native HTTP has neither limit, or the address isn't
 * complete yet). The hub sends no CORS headers, so a browser only reaches the
 * hub that served the page:
 * - 'mixed': an https page can't call an http:// hub at all (mixed content);
 * - 'cross': any other origin than the page's own.
 */
export function crossOriginHub(
  pageOrigin: string,
  hubUrl: string,
  native: boolean,
): 'mixed' | 'cross' | null {
  if (native) return null;
  let hub: URL;
  try {
    hub = new URL(hubUrl.trim());
  } catch {
    return null; // still typing, or no scheme yet (the form says so on submit)
  }
  if (hub.protocol !== 'http:' && hub.protocol !== 'https:') return null;
  let page: URL;
  try {
    page = new URL(pageOrigin);
  } catch {
    return null;
  }
  if (hub.origin === page.origin) return null;
  return page.protocol === 'https:' && hub.protocol === 'http:' ? 'mixed' : 'cross';
}
