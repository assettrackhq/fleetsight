// A span of messages evaluated as one pass over the unit's whole history would: prev() at its first
// message reads the valid message before it, not null.
import type { SensorDef } from '@routly/contract';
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
import { FIX, type Moment, type MomentBound, momentCursor, OVERLAY } from './along.js';
import { lastCaptured, lastNamedCarried, TELEMETRY_PARAMS } from './capturedInputs.js';
import {
  carry,
  holds,
  inputsFor,
  nullBare,
  needs as parametersOf,
  readsNoPrev,
} from './lookBack.js';
import { forwardMoments, readMoments } from './momentPages.js';
import { lastCarried } from './paramsRead.js';

type Run = ReturnType<typeof evaluateFrom>;
/// A page of the walk back: the memory it ends in, whether it was full and where it starts.
type Page = { state: EvalState; full: boolean; from: MomentBound | undefined };
const decided = (run: Run) => run.undecided.every((u) => u.size === 0);
type Options = { bounded?: boolean; budget?: { left: number }; captured?: boolean };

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
  { bounded = false, budget, captured = false }: Options = {},
): Promise<Map<string, SensorValue>[]> {
  return (await runSpan(ident, set, inputs, { bounded, budget, captured })).values;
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
  { bounded = false, budget, captured = false }: Options = {},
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
  const pages: Page[] = [];
  /// A value found can bring up a need the first run never reached, behind a `&&` or an `if`.
  for (let asked = 0; asked < needs.size; ) {
    asked = needs.size;
    const seed = await seedBefore(ident, set, start, needs, pages, bounded, budget, captured);
    if (!seed) break;
    state = seed;
    run = evaluateFrom(set, inputs, state);
    if (decided(run)) return { values: run.values, state };
    for (const missed of run.missed.values()) for (const key of missed) needs.add(key);
  }
  if (bounded) return { values: withoutUndecided(run), state };
  state = await replayTo(ident, set, start, captured);
  return { values: evaluateFrom(set, inputs, state).values, state };
}

const withoutUndecided = (run: Run) =>
  run.values.map((now, i) => {
    for (const id of run.undecided[i] ?? []) now.set(id, null);
    return now;
  });

/// The parameters a sensor reads without earlier messages. One whose bare read is null takes its
/// last reported value when a message leaves it out. A captured composite needs every parameter:
/// an absent input could otherwise short-circuit it to zero rather than leave it null.
function storedParameters(set: CompiledSet, def: SensorDef, captured = false): string[] {
  const parameters = [...new Set(parametersOf(set, def))];
  // Outside a captured event a composite still reads through the history, including its nulls.
  if (parameters.length > 1 && !captured) return [];
  return parameters.length > 0 &&
    !parameters.includes(FIX) &&
    parameters.every(
      (key) => !OVERLAY.includes(key) || (captured && TELEMETRY_PARAMS.includes(key)),
    ) &&
    readsNoPrev(set, def) &&
    (parameters.length > 1 || nullBare(set, def))
    ? parameters
    : [];
}

/**
 * The needs an indexed read of stored changes answers, whatever the history's length: a sensor of
 * one parameter reads what it was last sent, and one whose parameter was never sent is known to be
 * null. For a captured composite every parameter is recovered: an absent input can otherwise
 * short-circuit it to zero rather than leave it null. A value a `bounded` read cannot tell leaves
 * the need to the pages. `includeAt` follows the captured event order, where telemetry at `before`
 * comes first.
 */
export async function lastReported(
  ident: string,
  set: CompiledSet,
  before: Date,
  needs: Set<string>,
  bounded: boolean,
  captured = false,
  includeAt = false,
): Promise<EvalState & { reported: EvalState['lastParam'] }> {
  const seed = midHistory();
  const asked = [...needs].flatMap((key) => {
    const def = key.startsWith('s:') ? set.byId.get(key.slice(2)) : undefined;
    const parameters = def ? storedParameters(set, def, captured) : [];
    return def && parameters.length > 0 ? [{ id: def.id, parameters }] : [];
  });
  const parameters = [...new Set(asked.flatMap((a) => a.parameters))];
  const sent = captured
    ? new Map([
        ...(await lastCarried(
          ident,
          parameters.filter((key) => !TELEMETRY_PARAMS.includes(key)),
          before,
          false,
          includeAt,
        )),
        ...(await lastCaptured(
          ident,
          parameters.filter((key) => !TELEMETRY_PARAMS.includes(key)),
          before,
          includeAt,
        )),
        ...(await lastNamedCarried(
          ident,
          parameters.filter((key) => TELEMETRY_PARAMS.includes(key)),
          before,
          includeAt,
        )),
      ])
    : await lastCarried(ident, parameters, before, bounded);
  const told = [...sent].flatMap(([key, value]) => (value === undefined ? [] : [[key, value]]));
  const message = { at: before, params: Object.fromEntries(told), keys: new Set(sent.keys()) };
  const reported = new Map<string, string | number | boolean>(Object.entries(message.params));
  const [read] = evaluateFrom(set, [message], midHistory()).values;
  for (const { id, parameters } of asked) {
    const value = read?.get(id) ?? null;
    if (value !== null || parameters.every((key) => !sent.has(key))) seed.lastSensor.set(id, value);
  }
  // The moment reader needs the field values, but they are not a previous message's parameters.
  return Object.assign(seed, { reported });
}

/**
 * The memory just before `before`, holding each need (`s:<sensor id>`, `p:<parameter>`): from
 * `lastReported` where that answers it, otherwise from pages of 2, 20, 200, … up to
 * `lookBackPageMost` read backwards; null when a need is undecided further back or never found,
 * which only a run from the first message settles. A `bounded` read also gets null when the
 * first page of `lookBackPageMost` has not found it. `pages` holds the ones walked for earlier needs
 * of the same span, which are neither read nor run again.
 */
async function seedBefore(
  ident: string,
  set: CompiledSet,
  before: Date,
  needs: Set<string>,
  pages: Page[],
  bounded: boolean,
  budget: { left: number } | undefined,
  captured: boolean,
): Promise<EvalState | null> {
  // Events are indexed separately from the telemetry journal. Try whichever is newest before
  // paying for a merged look-back; neither may displace a newer value of the other.
  const seed = await lastReported(ident, set, before, needs, bounded, captured);
  if ([...needs].every((key) => holds(seed, key))) return seed;
  let bound: MomentBound = before;
  for (let k = 0; ; k += 1) {
    const size = Math.min(limits.sensors.latestPage * 10 ** k, limits.sensors.lookBackPageMost);
    let page = pages[k];
    if (!page) {
      if (budget && budget.left < size) return null;
      const rows: Moment[] = [
        ...((await readMoments([{ ident, before: bound, captured }], size)).get(ident) ?? []),
      ];
      if (budget) budget.left -= rows.length;
      rows.reverse();
      const [inputs = []] = await inputsFor([{ ident, set, rows, captured, merged: captured }]);
      const full = rows.length === size;
      page = {
        state: full ? midHistory() : historyStart(),
        full,
        from: rows[0] ? momentCursor(rows[0]) : undefined,
      };
      evaluateFrom(set, inputs, page.state);
      pages.push(page);
    }
    const { state, full, from } = page;
    // The first page reaching the first message is the whole history before the span.
    if (!full && k === 0) return state;
    for (const key of needs)
      if (!holds(seed, key) && carry(state, seed, key) === 'unsure') return null;
    if ([...needs].every((key) => holds(seed, key))) return seed;
    if (!full) return null;
    if (bounded && size === limits.sensors.lookBackPageMost)
      return captured ? lastReported(ident, set, before, needs, true, true) : null;
    bound = from ?? bound;
  }
}

/** The memory just before `before`, run from the unit's first message. */
async function replayTo(
  ident: string,
  set: CompiledSet,
  before: Date,
  captured: boolean,
): Promise<EvalState> {
  const state = historyStart();
  const size = limits.sensors.lookBackPageMost;
  for (let after: MomentBound | null = null; ; ) {
    const rows: Moment[] = (
      (await forwardMoments([{ ident, before: after, captured }], size)).get(ident) ?? []
    ).filter((r) => r.at < before);
    const [inputs = []] = await inputsFor([{ ident, set, rows, captured, merged: captured }]);
    evaluateFrom(set, inputs, state);
    const last = rows.at(-1);
    if (rows.length < size || !last) return state;
    after = momentCursor(last);
  }
}
