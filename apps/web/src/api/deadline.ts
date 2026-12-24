// The console's deadline on one request, and the caller's own way to cancel it. Every call goes
// through here, so a server or network that never answers ends as a failure instead of a spin.

import { MINUTE_MS } from '@routly/contract/plain';

/// Longer than the gateway's own deadline for a still off a card (50 s by default), the slowest
/// route the console calls.
export const REQUEST_DEADLINE_MS = MINUTE_MS;

/**
 * Runs one request with an abort signal that fires at the deadline or when `outside` aborts, and
 * rejects at the deadline even for a fetch that ignores its signal.
 */
export async function withDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>,
  outside?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rejectLeft!: (why: Error) => void;
  const left = new Promise<never>((_, reject) => {
    rejectLeft = reject;
  });
  const stop = () => {
    controller.abort();
    rejectLeft(new Error('request cancelled'));
  };
  if (outside?.aborted) stop();
  else outside?.addEventListener('abort', stop, { once: true });
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('request deadline'));
    }, REQUEST_DEADLINE_MS);
  });
  try {
    return await Promise.race([work(controller.signal), left, late]);
  } finally {
    clearTimeout(timer);
    outside?.removeEventListener('abort', stop);
  }
}
