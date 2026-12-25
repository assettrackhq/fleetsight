import { failed } from '../../infra/log.js';

type RetryWake = {
  at: number;
  timer: NodeJS.Timeout;
  signal?: AbortSignal;
  abort: () => void;
};

let pending: RetryWake | undefined;

function cancelWake(wake: RetryWake): void {
  if (pending !== wake) return;
  clearTimeout(wake.timer);
  wake.signal?.removeEventListener('abort', wake.abort);
  pending = undefined;
}

/// A retry is a process-wide job wake, not a reason to keep an otherwise idle job running. In
/// particular, its wall-clock timer must not hold open a job whose caller has stopped its clock.
export function wakeAt(
  due: number,
  signal: AbortSignal | undefined,
  run: () => Promise<unknown>,
): void {
  if (pending && pending.at <= due) return;
  if (pending) cancelWake(pending);
  let wake: RetryWake;
  const timer = setTimeout(
    () => {
      cancelWake(wake);
      run().catch((err: unknown) => failed('intake not run', err));
    },
    Math.max(0, due - Date.now()),
  );
  timer.unref();
  wake = { at: due, timer, signal, abort: () => cancelWake(wake) };
  pending = wake;
  signal?.addEventListener('abort', wake.abort, { once: true });
  if (signal?.aborted) cancelWake(wake);
}

export function cancelWakeAfter(signal?: AbortSignal): void {
  if (signal?.aborted && pending) cancelWake(pending);
}
