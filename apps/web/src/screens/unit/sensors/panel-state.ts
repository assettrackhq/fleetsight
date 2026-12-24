// What the sensor panel follows while a write is in flight: a create or detach moves it only from
// the panel that began it, a rename shows what the server kept, and one delete or detach is sent at a time.

import type { SensorBody } from '@routly/contract';

export type Open = { id: string } | { draft: SensorBody; n: number } | null;

/** The panel after a draft's create answered, if that draft is still open. */
export const afterCreate = (cur: Open, n: number, id: string): Open =>
  cur && 'draft' in cur && cur.n === n ? { id } : cur;

/** The panel after a detach answered, if the detached sensor is still open. */
export const afterDetach = (cur: Open, id: string, copy: string): Open =>
  cur && 'id' in cur && cur.id === id ? { id: copy } : cur;

/** Shows the trimmed name at once; a refused patch puts the saved name back. */
export function renamed(
  typed: string,
  saved: string,
  patch: (change: { name: string }) => Promise<unknown>,
  show: (name: string) => void,
): Promise<boolean | string> | boolean {
  const next = typed.trim();
  if (!next || next === saved) {
    show(saved);
    return false;
  }
  show(next);
  return patch({ name: next }).then((ok) => {
    const refused = ok === false || (typeof ok === 'string' && ok !== '') || ok instanceof Error;
    if (!refused) return true;
    show(saved);
    return typeof ok === 'string' ? ok : false;
  });
}

/** Runs one call per key at a time: a second caller while the first is held shares its promise. */
export function onceEach<K, A extends unknown[], V>(
  run: (key: K, ...rest: A) => Promise<V>,
): (key: K, ...rest: A) => Promise<V> {
  const pending = new Map<K, Promise<V>>();
  return (key, ...rest) => {
    const held = pending.get(key);
    if (held) return held;
    const promise = run(key, ...rest).finally(() => pending.delete(key));
    pending.set(key, promise);
    return promise;
  };
}
