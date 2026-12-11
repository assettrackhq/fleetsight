const plain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/**
 * `next` with every part that equals the same part of `prev` replaced by the one from `prev`, so a
 * poll that changed one unit hands back the same objects for the rest and anything memoised on
 * them can skip its render. `prev` itself comes back when nothing differs.
 */
export function share<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) return next;
  if (Array.isArray(next) && Array.isArray(prev)) {
    const items = next.map((item, i) => share(prev[i], item));
    return (
      items.length === prev.length && items.every((item, i) => item === prev[i]) ? prev : items
    ) as T;
  }
  if (plain(next) && plain(prev)) {
    const keys = Object.keys(next);
    const out: Record<string, unknown> = {};
    for (const key of keys) out[key] = share(prev[key], next[key]);
    const same =
      keys.length === Object.keys(prev).length && keys.every((key) => out[key] === prev[key]);
    return (same ? prev : out) as T;
  }
  return next;
}
