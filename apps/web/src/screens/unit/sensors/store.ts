// What a sensors list shows, a unit's or a template's, kept in step with its queue. Edits show at once; an answer
// replaces them only when no write waits behind it, and a refusal leaves the list stale until the
// queue is idle, when it reloads what the server keeps.

import type { SensorKind } from '@fleetsight-core/contract';
import type { SensorQueue } from './api';

type Item = { id: string; type: SensorKind };

export const systemLast = <T extends Item>(all: T[]) => [
  ...all.filter((s) => s.type !== 'system'),
  ...all.filter((s) => s.type === 'system'),
];

/** The list with `moved` put in the place of `target`, system sensors kept at the end. */
export function movedBefore<T extends Item>(all: T[], moved: string, target: string): T[] {
  const one = all.find((s) => s.id === moved);
  if (!one || moved === target || !all.some((s) => s.id === target)) return all;
  const rest = all.filter((s) => s.id !== moved);
  rest.splice(
    rest.findIndex((s) => s.id === target),
    0,
    one,
  );
  return systemLast(rest);
}

export function sensorStore<T extends Item, B, P extends Partial<T>, L extends { sensors: T[] }>(
  queue: SensorQueue<T, B, P, L>,
  show: (defs: T[]) => void,
  /** A receipt: what a write did, or why it was refused. */
  say: (text: string) => void,
  /** Each whole answer the list is set from, for what it holds beside the sensors. */
  heard: (answer: L) => void = () => {},
) {
  let defs: T[] | null = null;
  let stale = false;
  // Writes begun so far: a load that one began under answers from before it, even once it is done.
  let writes = 0;
  const set = (next: T[]) => {
    defs = next;
    show(next);
  };
  const map = (id: string, to: (s: T) => T) =>
    defs && set(defs.map((s) => (s.id === id ? to(s) : s)));

  /** Rejects when the server cannot be read; an answer that a write overtook is dropped. */
  async function load() {
    const began = writes;
    const got = await queue.load();
    if (queue.idle() && writes === began) {
      stale = false;
      set(systemLast(got.sensors));
      heard(got);
    } else {
      stale = true;
      settle();
    }
    return got;
  }

  async function write<A>(run: () => Promise<A>, done?: string) {
    writes += 1;
    try {
      const answer = await run();
      if (done) say(done);
      return answer;
    } catch (e) {
      say((e as Error).message);
      stale = true;
      return undefined;
    }
  }

  /** Called after every answer: the first idle moment after a refusal reloads. */
  function settle() {
    if (stale && queue.idle()) load().catch((e: Error) => say(e.message));
  }
  const fresh = () => queue.idle() && !stale;

  return {
    load,
    /** False when refused: the receipt said why, and the list reloads once the queue is idle. */
    async patch(id: string, change: P) {
      map(id, (s) => ({ ...s, ...change }));
      const got = await write(() => queue.patch(id, change));
      if (got && fresh()) map(id, () => got);
      settle();
      return got !== undefined;
    },
    async reorder(moved: string, target: string) {
      if (!defs) return;
      const next = movedBefore(defs, moved, target);
      if (next === defs) return;
      set(next);
      const got = await write(() => queue.order(next.map((s) => s.id)));
      if (got && fresh()) set(systemLast(got.sensors));
      settle();
    },
    async create(draft: B, done: string) {
      const made = await write(() => queue.create(draft), done);
      if (made && defs) set(systemLast([...defs, made]));
      settle();
      return made;
    },
    /** A write answered with the whole list: a template applied or left, a sensor detached. */
    async replace(run: () => Promise<L>, done: string) {
      const got = await write(run, done);
      // Nothing was shown ahead of the answer, so one a write overtook is read again once idle.
      if (got && fresh()) {
        set(systemLast(got.sensors));
        heard(got);
      } else if (got) stale = true;
      settle();
      return got;
    },
    async remove(id: string, done: string) {
      const gone = await write(() => queue.remove(id), done);
      if (gone && defs) set(defs.filter((s) => s.id !== id));
      settle();
      return gone !== undefined;
    },
  };
}
