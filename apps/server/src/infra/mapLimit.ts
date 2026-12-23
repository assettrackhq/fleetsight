// Runs an async mapper over a list with at most `limit` calls in flight, keeping the input order.
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, Math.trunc(limit)), items.length) },
    async () => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        out[index] = await run(items[index] as T, index);
      }
    },
  );
  await Promise.all(workers);
  return out;
}
