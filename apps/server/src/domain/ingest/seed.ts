// A span of messages evaluated as one pass over the unit's whole history would: prev() at its first
// message reads the valid message before it, not null.
import { limits } from '../../config/limits.js';
import {
  type CompiledSet,
  type EvalState,
  evaluateAlong,
  evaluateFrom,
  historyStart,
  type Input,
  midHistory,
  type SensorValue,
  usesPrev,
} from '../sensors/index.js';
import type { MessageRow } from './along.js';
import { carry, holds, inputsFor, readPage, readRows } from './lookBack.js';

type Run = ReturnType<typeof evaluateFrom>;
const decided = (run: Run) => run.undecided.every((u) => u.size === 0);

/**
 * Every sensor of `set` on each of `inputs`, contiguous and oldest first. A span whose values read
 * nothing before it costs no statement more. Otherwise what they read is looked for further back as
 * the latest read looks (`lookBack.ts`), and when that cannot decide them the history before the
 * span is run from the unit's first message, one page of `lookBackPageMost` at a time. `bounded`
 * stops short of both walks: the look back ends with its first page of `lookBackPageMost` and the
 * run is not made, so a value still undecided reads null and a reader who has not signed in cannot
 * start a walk over the unit's whole history.
 */
export async function evaluateSpan(
  ident: string,
  set: CompiledSet,
  inputs: Input[],
  { bounded = false } = {},
): Promise<Map<string, SensorValue>[]> {
  const start = inputs[0]?.at;
  if (!start || !usesPrev(set)) return evaluateAlong(set, inputs);
  let run = evaluateFrom(set, inputs, midHistory());
  if (decided(run)) return run.values;
  const needs = new Set([...run.missed.values()].flatMap((m) => [...m]));
  const seed = await seedBefore(ident, set, start, needs, bounded);
  if (seed) {
    run = evaluateFrom(set, inputs, seed);
    if (decided(run)) return run.values;
  }
  if (bounded) return withoutUndecided(run);
  return evaluateFrom(set, inputs, await replayTo(ident, set, start)).values;
}

const withoutUndecided = (run: Run) =>
  run.values.map((now, i) => {
    for (const id of run.undecided[i] ?? []) now.set(id, null);
    return now;
  });

/**
 * The memory just before `before`, holding each need (`s:<sensor id>`, `p:<parameter>`), from pages
 * of 2, 20, 200, … up to `lookBackPageMost` read backwards; null when a need is undecided further
 * back or never found, which only a run from the first message settles, and with `bounded` when the
 * first page of `lookBackPageMost` has not found it.
 */
async function seedBefore(
  ident: string,
  set: CompiledSet,
  before: Date,
  needs: Set<string>,
  bounded: boolean,
): Promise<EvalState | null> {
  const seed = midHistory();
  let bound = before;
  for (let k = 0; ; k += 1) {
    const size = Math.min(limits.sensors.latestPage * 10 ** k, limits.sensors.lookBackPageMost);
    const rows = [...((await readPage([{ ident, before: bound }], size)).get(ident) ?? [])];
    rows.reverse();
    const full = rows.length === size;
    const [inputs = []] = await inputsFor([{ ident, set, rows }]);
    const state = full ? midHistory() : historyStart();
    evaluateFrom(set, inputs, state);
    // The first page reaching the first message is the whole history before the span.
    if (!full && k === 0) return state;
    for (const key of needs)
      if (!holds(seed, key) && carry(state, seed, key) === 'unsure') return null;
    if ([...needs].every((key) => holds(seed, key))) return seed;
    if (!full || (bounded && size === limits.sensors.lookBackPageMost)) return null;
    bound = rows[0]?.at ?? bound;
  }
}

/** The memory just before `before`, run from the unit's first message. */
async function replayTo(ident: string, set: CompiledSet, before: Date): Promise<EvalState> {
  const state = historyStart();
  const size = limits.sensors.lookBackPageMost;
  for (let after: Date | null = null; ; ) {
    const page: MessageRow[] =
      (await readRows([{ ident, bound: after }], size, true)).get(ident) ?? [];
    const rows = page.filter((r) => r.at < before);
    const [inputs = []] = await inputsFor([{ ident, set, rows }]);
    evaluateFrom(set, inputs, state);
    const last = rows.at(-1);
    if (rows.length < size || !last) return state;
    after = last.at;
  }
}
