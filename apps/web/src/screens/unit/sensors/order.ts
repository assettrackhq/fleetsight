// How a unit's own sensors move: among the movable ones (not system, not a template's), with the
// template's sensors ahead and system ones last. These work out the whole order a move leaves, so a
// drop after a row or a move to the end is one send.

type Item = { id: string; type: string; template?: unknown };

export const movable = (s: Item) => s.type !== 'system' && !s.template;

const sameOrder = (a: Item[], b: Item[]) =>
  a.length === b.length && a.every((s, i) => s.id === b[i]?.id);

const rebuild = <T extends Item>(all: T[], own: T[]): T[] => {
  const queue = [...own];
  return all.map((s) => {
    if (!movable(s)) return s;
    return queue.shift() ?? s;
  });
};

/** The list with a movable sensor moved past the next movable one the list shows, up or down, or
 *  null; the ones it leaves out stay in the order. */
export function movedBy<T extends Item>(
  all: T[],
  id: string,
  step: -1 | 1,
  shown: (s: T) => boolean = () => true,
): T[] | null {
  const own = all.filter(movable);
  const at = own.findIndex((s) => s.id === id);
  if (at < 0) return null;
  let to = at + step;
  for (let s = own[to]; s && !shown(s); s = own[to]) to += step;
  if (!own[to]) return null;
  const [one] = own.splice(at, 1);
  if (!one) return null;
  own.splice(to, 0, one);
  return rebuild(all, own);
}

/** The list with `moved` dropped on `target`, before or after it; null when nothing changes. */
export function placed<T extends Item>(
  all: T[],
  moved: string,
  target: string,
  after: boolean,
): T[] | null {
  if (moved === target) return null;
  const own = all.filter(movable);
  const one = own.find((s) => s.id === moved);
  if (!one) return null;
  const rest = own.filter((s) => s.id !== moved);
  const at = rest.findIndex((s) => s.id === target);
  if (at < 0) return null;
  rest.splice(at + (after ? 1 : 0), 0, one);
  if (sameOrder(own, rest)) return null;
  return rebuild(all, rest);
}
