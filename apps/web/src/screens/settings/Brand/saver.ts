/**
 * Sends what `take` hands over, one write at a time: two in flight can reach the server out of
 * order, and the older value would win. What piles up meanwhile goes as soon as the write settles.
 */
export function oneAtATime<T>(take: () => T | null, write: (patch: T) => Promise<void>) {
  let busy = false;
  return async function run(): Promise<void> {
    if (busy) return;
    const patch = take();
    if (patch === null) return;
    busy = true;
    try {
      await write(patch);
    } finally {
      busy = false;
    }
    await run();
  };
}
