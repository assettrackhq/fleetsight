// Where "Back to the map" goes: the monitoring view (unit, panes, filters) a pane was
// opened in full from. Session storage, so it survives filter changes on the page it opened.
const KEY = 'fs-return';

export function rememberReturn() {
  try {
    sessionStorage.setItem(KEY, window.location.pathname + window.location.search);
  } catch {
    /* no storage: the page just shows no way back */
  }
}

export function returnTo(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function forgetReturn() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing kept, nothing to forget */
  }
}
