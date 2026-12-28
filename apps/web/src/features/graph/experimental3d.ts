/** Any value here shows the parked 3D view (`localStorage.setItem('km.experimental3d', '1')`). */
const EXPERIMENTAL_3D_KEY = 'km.experimental3d';

/** The 3D graph is parked: offered in dev builds, or with the flag above, only. */
export function experimental3d(): boolean {
  if (import.meta.env.DEV) return true;
  try {
    return localStorage.getItem(EXPERIMENTAL_3D_KEY) !== null;
  } catch {
    return false;
  }
}
