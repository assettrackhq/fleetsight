// How far back a unit's sensors look for their last valid value: page by page, each page ten times
// the one before up to `limits.sensors.lookBackPageMost`, one page held at a time, until every shown
// sensor has a value or the unit's stored messages run out. There is no depth limit: a sensor reads
// N/A only when no stored message ever gave it a valid value.
import type { Sensor, SensorDef } from '@routly/contract';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { paramKeys, telemetry } from '../../db/schema.js';
import {
  type CompiledSet,
  type EvalState,
  evaluateFrom,
  historyStart,
  midHistory,
  readingOf,
} from '../sensors/index.js';
import {
  type DerivedInput,
  inputsOf,
  type MessageRow,
  type Moment,
  type MomentBound,
  momentAt,
  momentCursor,
  OVERLAY,
} from './along.js';
import { capturedInputs } from './capturedInputs.js';
import { fromFixOnly } from './fixedOnly.js';
import { paramsAlongMany } from './paramsRead.js';

export { fromFixOnly, needs, nullBare, readsNoPrev } from './fixedOnly.js';

/**
 * Per ident, its newest `size` messages older than `before` (all when null), newest first; with
 * `fixed`, only messages with a fix.
 */
export type PageReader = (
  units: { ident: string; before: MomentBound | null; captured?: boolean }[],
  size: number,
  fixed?: boolean,
) => Promise<Map<string, Moment[]>>;

/// One statement per bound shape: a lateral walk along the primary key (ident, at) per unit, then
/// the key set of each row found by param_keys' primary key. Backward it answers newest first,
/// forward oldest first. With `fixed` the walk is along `telemetry_fixed` instead.
export async function readRows(
  units: { ident: string; bound: Date | null; inclusive?: boolean }[],
  size: number,
  forward: boolean,
  fixed = false,
): Promise<Map<string, MessageRow[]>> {
  const groups = forward
    ? [{ units, inclusive: false }]
    : [
        { units: units.filter((u) => u.inclusive !== true), inclusive: false },
        { units: units.filter((u) => u.inclusive === true), inclusive: true },
      ].filter((group) => group.units.length > 0);
  const out = new Map<string, MessageRow[]>();
  for (const group of groups) {
    const rows = await readRowsGroup(group.units, size, forward, fixed, group.inclusive);
    for (const [ident, page] of rows) out.set(ident, [...(out.get(ident) ?? []), ...page]);
  }
  for (const rows of out.values())
    rows.sort((a, b) => (a.at.getTime() - b.at.getTime()) * (forward ? 1 : -1));
  return out;
}

async function readRowsGroup(
  units: { ident: string; bound: Date | null }[],
  size: number,
  forward: boolean,
  fixed: boolean,
  inclusive: boolean,
): Promise<Map<string, MessageRow[]>> {
  const open = forward ? '-infinity' : 'infinity';
  const asked = db
    .select({
      ident: sql<string>`u.ident`.as('asked_ident'),
      bound: sql<string>`u.bound`.as('asked_bound'),
    })
    .from(
      sql`jsonb_to_recordset(${JSON.stringify(
        units.map((u) => ({
          ident: u.ident,
          bound: u.bound?.toISOString() ?? open,
        })),
      )}::jsonb) as u(ident text, bound timestamptz)`,
    )
    .as('asked');
  const page = db
    .select(columns(telemetry))
    .from(telemetry)
    .where(
      and(
        eq(telemetry.ident, asked.ident),
        fixed ? eq(telemetry.valid, true) : undefined,
        // A bare comparison ('infinity' for the first page), which the plan takes into the index
        // condition; an OR or a coalesce here stayed a filter, and each page would scan past every
        // row of the pages before it again.
        forward
          ? sql`${telemetry.at} > ${asked.bound}`
          : inclusive
            ? sql`${telemetry.at} <= ${asked.bound}`
            : sql`${telemetry.at} < ${asked.bound}`,
      ),
    )
    .orderBy(forward ? asc(telemetry.at) : desc(telemetry.at))
    .limit(size)
    .as('page');
  const { keysId: _, ...fields } = page._.selectedFields;
  const rows = await db
    .select({ ...fields, keys: paramKeys.keys })
    .from(asked)
    .innerJoinLateral(page, sql`true`)
    .leftJoin(paramKeys, eq(paramKeys.id, page.keysId))
    .orderBy(asc(page.ident), forward ? asc(page.at) : desc(page.at));
  const out = new Map<string, MessageRow[]>();
  for (const row of rows) {
    const list = out.get(row.ident);
    if (list) list.push(row);
    else out.set(row.ident, [row]);
  }
  return out;
}

export const readPage: PageReader = (units, size, fixed = false) =>
  readRows(
    units.map((u) => ({ ident: u.ident, bound: momentAt(u.before) })),
    size,
    false,
    fixed,
  );

/// Each page's rows, oldest first, as the set reads them: the parameters beyond the columns cost
/// nothing when no formula reads one.
export async function inputsFor(
  pages: {
    ident: string;
    set: CompiledSet;
    rows: Moment[];
    captured?: boolean;
    merged?: boolean;
  }[],
): Promise<DerivedInput[][]> {
  const keys = [...new Set(pages.flatMap((p) => p.set.parameters))].filter(
    (k) => !OVERLAY.includes(k),
  );
  const [params, captured] = await Promise.all([
    paramsAlongMany(
      pages.map((p) => ({
        ident: p.ident,
        times: p.rows.filter((r) => !('captured' in r)).map((r) => r.at),
      })),
      keys,
    ),
    capturedInputs(
      pages
        .filter((p) => p.captured === true && p.merged !== true)
        .flatMap((p) => {
          const first = p.rows[0]?.at;
          const last = p.rows.at(-1)?.at;
          return first && last && p.captured
            ? [{ ident: p.ident, from: first, to: last, keys: p.set.parameters, forward: true }]
            : [];
        }),
    ),
  ]);
  return pages.map((p, i) => {
    const present = new Set(p.rows.flatMap((r) => ('captured' in r ? [r.id] : [])));
    // A merged page is already bounded exactly. Only telemetry-only pages need event evidence
    // fetched over their time window; evaluating a merged page's siblings twice would advance
    // prev() twice when a cursor reaches them on a later page.
    const extra = (captured.get(p.ident) ?? []).filter((e) => !present.has(e.id));
    const teleParams = p.rows.filter((r) => !('captured' in r)).map((_, j) => params[i]?.[j] ?? {});
    return inputsOf(p.rows, teleParams, extra);
  });
}

/** One unit's look-back: what it found so far and where the next page starts. */
export interface Walk {
  ident: string;
  /** Event evidence is demand-driven: N9M provenance and a compiled field must both ask for it. */
  captured: boolean;
  set: CompiledSet;
  /** Shown sensors without a value yet. */
  open: SensorDef[];
  /** Shown sensors whose newest value read past the page it was in (`prev()` across the edge). */
  blocked: SensorDef[];
  found: Map<string, Sensor>;
  before: MomentBound | null;
  done: boolean;
  /** What the blocked values read from before their page (`s:<id>`, `p:<name>`). */
  needs: Set<string>;
  /** The oldest page a sensor blocked in starts here; the replay starts here too. */
  from: Date | null;
  /** The newest value of each need older than `from`, as found further back. */
  seed: EvalState;
  /** A need is itself undecided further back, or never found: replay from the first message. */
  fromFirst: boolean;
  /** Every open sensor is `fromFixOnly`: the walk reads only messages with a fix. */
  fixedOnly: boolean;
  /**
   * The unit has messages stored before key sets: `above` is just above the newest of them, and
   * `keyless` the shown sensors that no message with a key set can give a value.
   */
  legacy?: { above: Date; keyless: Set<string> };
}

/// A key memory holds is a found value; null is one only where the parameter was never sent.
export const holds = (state: EvalState, key: string) =>
  key.startsWith('p:') ? state.lastParam.has(key.slice(2)) : state.lastSensor.has(key.slice(2));

/** Copies a need from the state a span ended with into `to`; `'unsure'` when it is undecided there. */
export function carry(from: EvalState, to: EvalState, key: string): boolean | 'unsure' {
  const name = key.slice(2);
  if (key.startsWith('p:')) {
    const v = from.lastParam.get(name);
    if (v !== undefined) to.lastParam.set(name, v);
    return v !== undefined;
  }
  if (from.unsure.has(name)) return 'unsure';
  const v = from.lastSensor.get(name);
  if (v !== undefined) to.lastSensor.set(name, v);
  return v !== undefined;
}

const seeded = (w: Walk) => [...w.needs].every((k) => holds(w.seed, k));

/** Nothing older can change the walk's answer: every sensor found, and every need too. */
export const answered = (w: Walk) =>
  w.open.length === 0 && (w.blocked.length === 0 || w.fromFirst || seeded(w));

/**
 * Evaluates each walk's page oldest first and takes for each open sensor its newest non-null value.
 * A full page starts somewhere in the unit's history, so a value that reads before it through
 * `prev()` is undecided; a sensor whose newest value is undecided cannot be answered by older rows
 * and is blocked, for `replayForward`. The pages older than a block are then read for what it
 * missed: a parameter, or a sensor whose own chain reads no `prev()`, is exact in any page, so its
 * newest value there is what the blocked page's start remembered. A short page reaches the unit's
 * first message, and every value in it is exact.
 */
export async function evaluatePages(
  walks: Walk[],
  pages: Map<string, Moment[]>,
  size: number,
): Promise<void> {
  const pageRows = walks.map((w) => [...(pages.get(w.ident) ?? [])].reverse());
  const inputs = await inputsFor(
    walks.map((w, i) => ({
      ident: w.ident,
      set: w.set,
      rows: pageRows[i] ?? [],
      captured: w.captured,
      merged: w.captured,
    })),
  );
  walks.forEach((w, i) => {
    const rows = pageRows[i] ?? [];
    const page = inputs[i] ?? [];
    const full = rows.length === size;
    const state = full ? midHistory() : historyStart();
    const { values, undecided, missed } = evaluateFrom(w.set, page, state);
    let blocked = false;
    w.open = w.open.filter((d) => {
      for (let j = page.length - 1; j >= 0; j -= 1) {
        if (undecided[j]?.has(d.id)) {
          w.blocked.push(d);
          for (const k of missed.get(d.id) ?? []) w.needs.add(k);
          blocked = true;
          return false;
        }
        const v = values[j]?.get(d.id) ?? null;
        if (v !== null) {
          w.found.set(d.id, readingOf(d, v, page[j]?.at ?? null));
          return false;
        }
      }
      return true;
    });
    if (blocked) {
      w.from = rows[0]?.at ?? null;
      w.seed = midHistory();
    } else if (w.blocked.length > 0 && !w.fromFirst) {
      for (const k of w.needs)
        if (!holds(w.seed, k) && carry(state, w.seed, k) === 'unsure') w.fromFirst = true;
      // The first message reached and a need never found: it is null, which a seed cannot say, so
      // the replay starts at the first message instead.
      if (!full && !seeded(w)) w.fromFirst = true;
    }
    w.before = rows[0] ? momentCursor(rows[0]) : null;
    w.done = !full || answered(w);
  });
}

/**
 * Pages 2, 20, 200, … up to `lookBackPageMost`, then that size until each walk is done. A sensor
 * whose parameter is carried but whose value never passes its bounds or validator walks the whole
 * history: O(log m) + n / lookBackPageMost statements, one page in memory at a time. That is the
 * price of never leaving a stored value out.
 */
export async function walkBack(walks: Walk[], read: PageReader): Promise<void> {
  let walking = walks.filter((w) => !w.done);
  for (let k = 1; walking.length > 0; k += 1) {
    // A sensor found on the last page can leave only fix-key sensors open; `before` carries on.
    for (const w of walking) {
      const free = w.blocked.length === 0 && w.open.length > 0;
      w.fixedOnly ||= free && w.open.every((d) => fromFixOnly(w.set, d));
      // Keyed rows are all newer than legacy ones and give these sensors nothing: skip them.
      const l = w.legacy;
      if (l && free && w.open.every((d) => l.keyless.has(d.id))) {
        const before = momentAt(w.before);
        if (before === null || before > l.above) w.before = l.above;
      }
    }
    const size = Math.min(limits.sensors.latestPage * 10 ** k, limits.sensors.lookBackPageMost);
    for (const fixed of [false, true])
      for (const group of inGroups(
        walking.filter((w) => w.fixedOnly === fixed),
        size,
      )) {
        const asked = group.map((w) => ({ ident: w.ident, before: w.before }));
        await evaluatePages(group, await read(asked, size, fixed), size);
      }
    walking = walking.filter((w) => !w.done);
  }
}

/// As many units per statement as keep what it returns within one page of `lookBackPageMost`
/// rows, so a fleet walking back never holds more than that at once. The first page of a latest
/// read (`latestPage` rows a unit, `limits.sensors.units` units) is one statement as it stands.
export function inGroups<T>(list: T[], size: number): T[][] {
  const per = Math.max(1, Math.floor(limits.sensors.lookBackPageMost / size));
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += per) out.push(list.slice(i, i + per));
  return out;
}
