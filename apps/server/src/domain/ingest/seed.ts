// A span of messages evaluated as one pass over the unit's whole history would: prev() at its first
// message reads the valid message before it, not null.
import { limits } from '../../config/limits.js';
import {
  type CompiledSet,
  type EvalState,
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
  { bounded = false, budget }: { bounded?: boolean; budget?: { left: number } } = {},
): Promise<Map<string, SensorValue>[]> {
  return (await runSpan(ident, set, inputs, { bounded, budget })).values;
}

/**
 * `evaluateSpan`, with the memory the run ended in, for a span that follows on to carry on from.
 * Where the run started in the middle of the history that memory may not know a value from before
 * the span, and a run from it says so in its `undecided`.
 */
export async function runSpan(
  ident: string,
  set: CompiledSet,
  inputs: Input[],
  { bounded = false, budget }: { bounded?: boolean; budget?: { left: number } } = {},
): Promise<{ values: Map<string, SensorValue>[]; state: EvalState }> {
  const start = inputs[0]?.at;
  if (!start || !usesPrev(set)) {
    const state = historyStart();
    return { values: evaluateFrom(set, inputs, state).values, state };
  }
  let state = midHistory();
  let run = evaluateFrom(set, inputs, state);
  if (decided(run)) return { values: run.values, state };
  const needs = new Set([...run.missed.values()].flatMap((m) => [...m]));
  const seed = await seedBefore(ident, set, start, needs, bounded, budget);
  if (seed) {
    state = seed;
    run = evaluateFrom(set, inputs, state);
    if (decided(run)) return { values: run.values, state };
  }
  if (bounded) return { values: withoutUndecided(run), state };
  state = await replayTo(ident, set, start);
  return { values: evaluateFrom(set, inputs, state).values, state };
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
  budget?: { left: number },
): Promise<EvalState | null> {
  const seed = midHistory();
  let bound = before;
  for (let k = 0; ; k += 1) {
    const size = Math.min(limits.sensors.latestPage * 10 ** k, limits.sensors.lookBackPageMost);
    if (budget && budget.left < size) return null;
    const rows = [...((await readPage([{ ident, before: bound }], size)).get(ident) ?? [])];
    if (budget) budget.left -= rows.length;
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
