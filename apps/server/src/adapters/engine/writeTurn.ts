// A write whose transaction spans everything it does, its audit row included. A lane waited for inside
// that transaction can deadlock: the turn holding the lane may wait for a row the transaction wrote,
// and the database sees only one of the two waits. A lane released inside it lets a batch in before
// the write is committed. So its lanes are taken before the transaction opens and kept until it ends.
import { AsyncLocalStorage } from 'node:async_hooks';
import { failed } from '../../infra/log.js';
import { type Lane, LanesNeeded, serially, withoutLanes } from './lanes.js';

const owing = new AsyncLocalStorage<(() => Promise<void>)[]>();

/**
 * Runs `write`, which opens its own transaction, holding `lanes` and every lane it asks for inside.
 * Which those are is known only once the write has read its rows, so a write that asks for one it
 * does not hold is rolled back by the refusal and run again holding it.
 */
export async function writeTurn<T>(write: () => Promise<T>, lanes: Lane[] = []): Promise<T> {
  let holds = lanes;
  for (;;) {
    const owed: (() => Promise<void>)[] = [];
    const work = () => owing.run(owed, write);
    try {
      const done = await (holds.length > 0 ? serially(holds, work) : withoutLanes(work));
      /// The write is saved by now, so a failure is logged and not answered as a failed write.
      for (const one of owed)
        await one().catch((err: unknown) => failed('work owed by a write not done', err));
      return done;
    } catch (err) {
      if (!(err instanceof LanesNeeded)) throw err;
      holds = [...holds, ...err.lanes];
    }
  }
}

/// Runs `work` once the `writeTurn` it is called in has committed and released its lanes, or now
/// outside one. For what a write owes many units: taking their lanes ahead would stop their ingest.
export async function afterWrite(work: () => Promise<void>): Promise<void> {
  const owed = owing.getStore();
  if (owed) owed.push(work);
  else await work();
}

/// Runs a write that will be rolled back: what it owes is dropped with it.
export const owingNothing = <T>(work: () => Promise<T>): Promise<T> => owing.run([], work);
