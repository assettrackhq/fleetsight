import type { Location, To } from 'react-router-dom';

/** Whether an address is a Settings address, matched as the router matches it. */
export function isSettingsPath(pathname: string): boolean {
  return pathname.toLowerCase().startsWith('/settings');
}

type BackgroundState = { backgroundLocation?: Location } | null | undefined;

/**
 * The screen a location draws over: the background a Settings modal holds, the home screen for
 * a typed or reloaded Settings address, and the location itself on any other screen.
 */
export function backgroundOf(location: Location): Location {
  if (!isSettingsPath(location.pathname)) return location;
  const state = location.state as BackgroundState;
  return (
    state?.backgroundLocation ?? {
      ...location,
      pathname: '/',
      search: '',
      hash: '',
      state: null,
    }
  );
}

/** The pathname the frame's screen-swap key follows. */
export function contentPathOf(location: Location): string {
  return backgroundOf(location).pathname;
}

const settingsPathOf = (to: To): string | null => {
  if (typeof to === 'string') return to;
  if (typeof to.pathname === 'string') return to.pathname;
  return null;
};

/**
 * The state a move keeps: opening a Settings address from another screen carries that screen as
 * its background, so the modal draws over it; a move on a Settings address keeps the state it had.
 */
export function keptState(to: To, state: unknown, location: Location): unknown {
  const path = settingsPathOf(to);
  if (!path || path.startsWith('?') || path.startsWith('#')) return state ?? location.state ?? null;
  if (!isSettingsPath(path)) return state;
  if (isSettingsPath(location.pathname)) return state ?? location.state ?? null;
  const extra =
    state && typeof state === 'object' && !Array.isArray(state)
      ? (state as Record<string, unknown>)
      : null;
  return { ...extra, backgroundLocation: location };
}
