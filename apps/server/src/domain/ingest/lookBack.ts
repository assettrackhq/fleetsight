// How far back a unit's sensors look for their last valid value: page by page, each page ten times
// the one before up to `limits.sensors.lookBackPageMost`, one page held at a time, until every shown
// sensor has a value or the unit's stored messages run out. There is no depth limit: a sensor reads
// N/A only when no stored message ever gave it a valid value.
import type { Sensor, SensorDef } from '@fleetsight-core/contract';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db, rowsOf } from '../../db/client.js';
import { paramKeys, sensorChange, telemetry } from '../../db/schema.js';
import {
  type CompiledSet,
  type EvalState,
  evaluateAlong,
  evaluateFrom,
  historyStart,
  type Input,
  midHistory,
  readingOf,
} from '../sensors/index.js';
import { FIXED, inputsOf, type MessageRow, OVERLAY } from './along.js';
import { paramsAlongMany } from './paramsRead.js';

/**
 * Per ident, its newest `size` messages older than `before` (all when null), newest first; with
 * `fixed`, only messages with a fix.
 */
export type PageReader = (
  units: { ident: string; before: Date | null }[],
  size: number,
  fixed?: boolean,
) => Promise<Map<string, MessageRow[]>>;

/// One statement for every unit: a lateral walk along the primary key (ident, at) per unit, then
/// the key set of each row found by param_keys' primary key. Backward it answers newest first,
/// forward oldest first. With `fixed` the walk is along `telemetry_fixed` instead.
export async function readRows(
  units: { ident: string; bound: Date | null }[],
  size: number,
  forward: boolean,
  fixed = false,
): Promise<Map<string, MessageRow[]>> {
  const open = forward ? '-infinity' : 'infinity';
  const asked = db
    .select({
      ident: sql<string>`u.ident`.as('asked_ident'),
      bound: sql<string>`u.bound`.as('asked_bound'),
    })
    .from(
      sql`jsonb_to_recordset(${JSON.stringify(
        units.map((u) => ({ ident: u.ident, bound: u.bound?.toISOString() ?? open })),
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
        forward ? sql`${telemetry.at} > ${asked.bound}` : sql`${telemetry.at} < ${asked.bound}`,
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
    units.map((u) => ({ ident: u.ident, bound: u.before })),
    size,
    false,
    fixed,
  );

/// Each page's rows, oldest first, as the set reads them: the parameters beyond the columns cost
/// nothing when no formula reads one.
export async function inputsFor(
  pages: { ident: string; set: CompiledSet; rows: MessageRow[] }[],
): Promise<Input[][]> {
  const keys = [...new Set(pages.flatMap((p) => p.set.parameters))].filter(
    (k) => !OVERLAY.includes(k),
  );
  const params = await paramsAlongMany(
    pages.map((p) => ({ ident: p.ident, times: p.rows.map((r) => r.at) })),
    keys,
  );
  return pages.map((p, i) => inputsOf(p.rows, params[i] ?? []));
}

/** One unit's look-back: what it found so far and where the next page starts. */
export interface Walk {
  ident: string;
  set: CompiledSet;
  /** Shown sensors without a value yet. */
  open: SensorDef[];
  /** Shown sensors whose newest value read past the page it was in (`prev()` across the edge). */
  blocked: SensorDef[];
  found: Map<string, Sensor>;
  before: Date | null;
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
}

/// Memory only holds non-null values, so a key it holds is a found value.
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
  pages: Map<string, MessageRow[]>,
  size: number,
): Promise<void> {
  const pageRows = walks.map((w) => [...(pages.get(w.ident) ?? [])].reverse());
  const inputs = await inputsFor(
    walks.map((w, i) => ({ ident: w.ident, set: w.set, rows: pageRows[i] ?? [] })),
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
    w.before = rows[0]?.at ?? null;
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
    for (const w of walking)
      w.fixedOnly ||=
        w.blocked.length === 0 && w.open.length > 0 && w.open.every((d) => fromFixOnly(w.set, d));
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

/** Every parameter a sensor's value can come from: its formula's, and those of what it reads. */
export function needs(set: CompiledSet, def: SensorDef, seen = new Set<string>()): string[] {
  if (seen.has(def.id)) return [];
  seen.add(def.id);
  const refs = set.formulas.get(def.id)?.references;
  const read = [...(refs?.sensors ?? []), ...(refs?.previous ?? [])]
    .map((n) => set.byName.get(n.toLowerCase()))
    .concat(def.validator ? [set.byId.get(def.validator.sensorId)] : []);
  return [...(refs?.parameters ?? []), ...read.flatMap((d) => (d ? needs(set, d, seen) : []))];
}

/**
 * A sensor whose every parameter comes from a fix, that reads no earlier message, and that is null
 * when none of its parameters is carried: every message without a fix gives it null, so skipping
 * them to the newest message with one finds the same value.
 */
export function fromFixOnly(set: CompiledSet, def: SensorDef): boolean {
  const p = needs(set, def);
  if (p.length === 0 || !p.every((k) => FIXED.includes(k))) return false;
  const seen = new Set<string>();
  const stack = [def];
  for (let d = stack.pop(); d; d = stack.pop()) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const f = set.formulas.get(d.id);
    if (!f || f.references.previous.length > 0 || /\bprev\s*\(/.test(f.source)) return false;
    for (const n of f.references.sensors) {
      const r = set.byName.get(n.toLowerCase());
      if (r) stack.push(r);
    }
    const v = d.validator ? set.byId.get(d.validator.sensorId) : undefined;
    if (v) stack.push(v);
  }
  return nullBare(set, def);
}

/** Whether the sensor reads null on a message that carries no key at all. */
export function nullBare(set: CompiledSet, def: SensorDef): boolean {
  const bare = evaluateAlong(set, [{ at: new Date(0), params: {}, keys: new Set() }]);
  return (bare[0]?.get(def.id) ?? null) === null;
}

/**
 * Whether each unit ever carried each parameter, in at most two statements whatever the history:
 * its key sets, whether its oldest row predates key sets (all such rows are older than any keyed
 * one) and whether any message had a fix (the fix keys come from nothing else), then, for a unit that has such rows, a probe of `sensor_change` per key outside
 * the columns.
 */
export async function carriedBy(
  idents: string[],
  wanted: string[],
): Promise<Map<string, (p: string) => boolean>> {
  const found = await rowsOf<{
    ident: string;
    keys: string[] | null;
    none: boolean;
    fix: boolean;
  }>(sql`
    select u.ident, p.keys, legacy.none, fixed.fix
    from jsonb_array_elements_text(${JSON.stringify(idents)}::jsonb) as u(ident)
    left join ${paramKeys} p on p.ident = u.ident
    cross join lateral (
      select t.keys_id is null as none from ${telemetry} t
      where t.ident = u.ident order by t.at asc limit 1
    ) legacy
    cross join lateral (
      select exists (select 1 from ${telemetry} t where t.ident = u.ident and t.valid) as fix
    ) fixed`);
  const keys = new Map(idents.map((i) => [i, new Set<string>(['position.valid'])]));
  const legacy = new Set<string>();
  const fix = new Set<string>();
  for (const r of found) {
    for (const k of r.keys ?? []) keys.get(r.ident)?.add(k);
    if (r.none) legacy.add(r.ident);
    if (r.fix) fix.add(r.ident);
  }
  for (const i of legacy) for (const k of OVERLAY) if (!FIXED.includes(k)) keys.get(i)?.add(k);
  for (const i of fix) for (const k of FIXED) keys.get(i)?.add(k);
  const probe = [...new Set(wanted)].filter((k) => !OVERLAY.includes(k));
  if (legacy.size > 0 && probe.length > 0) {
    const changed = await rowsOf<{ ident: string; key: string }>(sql`
      select i.ident, k.key
      from jsonb_array_elements_text(${JSON.stringify([...legacy])}::jsonb) as i(ident)
      cross join jsonb_array_elements_text(${JSON.stringify(probe)}::jsonb) as k(key)
      where exists (select 1 from ${sensorChange} s where s.ident = i.ident and s.key = k.key)`);
    for (const r of changed) keys.get(r.ident)?.add(r.key);
  }
  return new Map(idents.map((i) => [i, (p: string) => keys.get(i)?.has(p) ?? false]));
}
