// Tells the console that the session behind a call is gone, so it asks who is signed in again.

let listener: (() => void) | null = null;

/** Registers who hears of a lost session; returns the way to stop. One console is mounted at a time. */
export function onSessionLost(heard: () => void): () => void {
  listener = heard;
  return () => {
    if (listener === heard) listener = null;
  };
}

export function sessionLost(): void {
  listener?.();
}

/// Where a 401 means something other than an expired session: sign-in and the re-asked password
/// answer 401 for a wrong credential, and a public link answers it for a wrong link password.
export function answersOwn401(path: string): boolean {
  return path.startsWith('/auth/') || path.startsWith('/share/') || path.startsWith('/shared/');
}
