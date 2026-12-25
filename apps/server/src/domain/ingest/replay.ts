// The blocked sensors of a look-back, evaluated forward with the evaluator's memory carried from
// page to page, so each reads what one pass over the whole history would.
import type { SensorDef } from '@routly/contract';
import { limits } from '../../config/limits.js';
import { type EvalState, evaluateFrom, historyStart, readingOf } from '../sensors/index.js';
import type { MomentBound } from './along.js';
import { momentCursor } from './along.js';
import { inGroups, inputsFor, type Walk } from './lookBack.js';
import { forwardMoments } from './momentPages.js';

type Run = { w: Walk; state: EvalState; after: MomentBound | null };

/**
 * From the oldest page a sensor blocked in, its memory seeded by the walk, when every need was a
 * parameter or a sensor without `prev()` in its chain. Otherwise from the unit's first message: an
 * accumulator such as `(prev($[A]) ?? 0) + 1` is undecided on every page that starts mid-history,
 * because its value depends on every message before, so only a run from the first message, where
 * memory is known to be empty, decides it. Pages of `lookBackPageMost`, one in memory at a time.
 */
export async function replayForward(walks: Walk[]): Promise<void> {
  const blocked = walks.filter((w) => w.blocked.length > 0);
  const near = blocked.filter((w) => !w.fromFirst && w.from !== null);
  const first = blocked.filter((w) => w.fromFirst || w.from === null);
  // The stamp is to the millisecond, so a millisecond earlier is the page's first row inclusive.
  const left = await replayAll(
    near.map((w) => ({ w, state: w.seed, after: new Date((w.from as Date).getTime() - 1) })),
    true,
  );
  // Run once more from the first message: a seed covers what the blocked values read on the walk
  // back, and a replay that reads more is undecided again; and a blocked sensor that reads null on
  // every message from `from` on has its last valid value before `from`, where the walk evaluated
  // it only from an unknown state (a bound or a validator can null a value that read prev()).
  await replayAll(
    [...first, ...left].map((w) => ({ w, state: historyStart(), after: null })),
    false,
  );
}

/// One unit per statement: a forward page is already `lookBackPageMost` rows.
async function replayAll(runs: Run[], near: boolean): Promise<Walk[]> {
  const left: Walk[] = [];
  for (const group of inGroups(runs, limits.sensors.lookBackPageMost))
    left.push(...(await replay(group, near)));
  return left;
}

/**
 * Each run to the newest message; the walks whose newest value was still undecided, or, from
 * `near` a start mid-history, that left a blocked sensor without any value.
 */
async function replay(runs: Run[], near: boolean): Promise<Walk[]> {
  const size = limits.sensors.lookBackPageMost;
  const newest = new Map<Walk, Map<SensorDef, { v: number | string; at: Date } | 'undecided'>>();
  let going = runs;
  while (going.length > 0) {
    const pages = await forwardMoments(
      going.map((g) => ({ ident: g.w.ident, before: g.after, captured: g.w.captured })),
      size,
    );
    const rows = going.map((g) => pages.get(g.w.ident) ?? []);
    const inputs = await inputsFor(
      going.map((g, i) => ({
        ident: g.w.ident,
        set: g.w.set,
        rows: rows[i] ?? [],
        captured: g.w.captured,
        merged: g.w.captured,
      })),
    );
    going = going.filter((g, i) => {
      const page = inputs[i] ?? [];
      const { values, undecided } = evaluateFrom(g.w.set, page, g.state);
      const last = page.at(-1);
      const outcome = newest.get(g.w) ?? new Map();
      newest.set(g.w, outcome);
      for (const d of g.w.blocked)
        for (let j = page.length - 1; j >= 0; j -= 1) {
          const v = values[j]?.get(d.id) ?? null;
          const at = page[j]?.at;
          if (undecided[j]?.has(d.id)) outcome.set(d, 'undecided');
          else if (v !== null && at) outcome.set(d, { v, at });
          else continue;
          break;
        }
      g.after = last ? momentCursor(last.origin) : g.after;
      return page.length === size;
    });
  }
  const left: Walk[] = [];
  for (const [w, outcome] of newest) {
    const undecided = [...outcome.values()].includes('undecided');
    if (undecided || (near && outcome.size < w.blocked.length)) left.push(w);
    else
      for (const [d, o] of outcome)
        if (o !== 'undecided') w.found.set(d.id, readingOf(d, o.v, o.at));
  }
  return left;
}
