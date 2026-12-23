// Work a request starts after its answer has gone: the caller never waits for it, so nothing else
// would either. Kept here so a test can wait for it to settle instead of sleeping, and so a
// failure is logged at once rather than swallowed.

const running = new Set<Promise<unknown>>();

/// Runs `work` in the background and calls `onError` when it rejects. The returned promise never
/// rejects, so a caller may ignore it without an unhandled rejection.
export function inBackground<T>(work: Promise<T>, onError?: (err: unknown) => void): void {
  const tracked = work.then(
    () => undefined,
    (err) => {
      onError?.(err);
    },
  );
  running.add(tracked);
  void tracked.finally(() => running.delete(tracked));
}

/// Resolves once every background piece started so far has finished, including pieces started
/// by earlier pieces while waiting.
export async function backgroundSettled(): Promise<void> {
  while (running.size > 0) await Promise.all([...running]);
}
