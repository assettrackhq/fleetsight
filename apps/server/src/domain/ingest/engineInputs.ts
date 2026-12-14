// The ignition and the mileage the interval engine reads off each fix: the unit's Ignition and
// Mileage sensors, evaluated over its stored messages as one pass over its whole history would, so
// the live feed and a recompute read the same values.

import { and, asc, eq, sql } from 'drizzle-orm';
import type { VehicleMessages } from '../../adapters/engine/index.js';
import { columns, db } from '../../db/client.js';
import { paramKeys, telemetry, vehicle } from '../../db/schema.js';
import {
  type CompiledSet,
  compileSet,
  ENGINE_TYPES,
  type EvalState,
  evaluateFrom,
  feeding,
  type SensorValue,
  sensorsOf,
  usesPrev,
} from '../sensors/index.js';
import type { MessageRow } from './along.js';
import { inputsFor } from './lookBack.js';
import { runSpan } from './seed.js';

type Values = Map<string, SensorValue>;

/// Where a unit's last span ended: the memory prev() reads on from and the values at that message.
interface Carried {
  thread: string;
  set: string;
  after: Date;
  values: Values;
  state: EvalState;
}

/// Per unit and per path, the live feed's and the recompute's: a span that starts after the last
/// one ended reads from there instead of looking back again. One that starts behind it, after a late
/// message or a failed chunk, or with another set, looks back as a first span does.
const carried = new Map<string, Carried>();

const { keysId: _, ...fields } = columns(telemetry);

/// Each window's stored messages, oldest first, in one statement: from `from` on, or after it with
/// `after`, up to `to`; with `fixed`, only those with a fix.
async function windowRows(
  windows: { from: Date; after: boolean; to: Date; ident: string; fixed: boolean }[],
): Promise<MessageRow[][]> {
  if (windows.length === 0) return [];
  const asked = db
    .select({
      i: sql<number>`w.i`.as('w_i'),
      ident: sql<string>`w.ident`.as('w_ident'),
      from: sql`w.from_at`.as('w_from'),
      after: sql<boolean>`w.after`.as('w_after'),
      to: sql`w.to_at`.as('w_to'),
      fixed: sql<boolean>`w.fixed`.as('w_fixed'),
    })
    .from(
      sql`jsonb_to_recordset(${JSON.stringify(
        windows.map((w, i) => ({ ...w, i, from_at: w.from, to_at: w.to })),
      )}::jsonb) as w(i int, ident text, from_at timestamptz, after boolean, to_at timestamptz, fixed boolean)`,
    )
    .as('asked');
  const rows = await db
    .select({ i: asked.i, ...fields, keys: paramKeys.keys })
    .from(asked)
    .innerJoin(
      telemetry,
      and(
        eq(telemetry.ident, asked.ident),
        sql`(${telemetry.at} > ${asked.from} or (not ${asked.after} and ${telemetry.at} = ${asked.from}))`,
        sql`${telemetry.at} <= ${asked.to}`,
        sql`(not ${asked.fixed} or ${telemetry.valid})`,
      ),
    )
    .leftJoin(paramKeys, eq(paramKeys.id, telemetry.keysId))
    .orderBy(asc(asked.i), asc(telemetry.at));
  const out = windows.map((): MessageRow[] => []);
  for (const { i, ...row } of rows) out[i]?.push(row);
  return out;
}

interface Unit {
  entry: VehicleMessages;
  ident: string;
  set: CompiledSet;
  key: string;
  shape: string;
  from: Carried | undefined;
}

const idOf = (set: CompiledSet, type: string) => set.order.find((d) => d.type === type)?.id;

/**
 * The entries with each fix's `ignition` and `mileage` taken from the unit's sensors: on when its
 * Ignition sensor reads 1, off when it reads 0 or nothing, and off without one, which then detects
 * trips by speed; the Mileage sensor's value, or null when there is none or it reads nothing.
 * `ask` names the recompute the entries are a chunk of; without one they are the live feed's.
 * One statement for the sensors and one for the messages whatever the batch holds, and the
 * parameters beyond the columns only when a formula reads one.
 */
export async function engineInputs(
  entries: VehicleMessages[],
  ask?: string,
): Promise<VehicleMessages[]> {
  const thread = ask ?? 'live';
  const defs = await sensorsOf(entries.map((e) => e.vehicleId));
  const units: Unit[] = [];
  for (const entry of entries) {
    const first = entry.messages[0];
    const fed = feeding(defs.get(entry.vehicleId) ?? [], ENGINE_TYPES);
    const set = compileSet(fed);
    // A stored set that does not compile cannot come through the API; it reads nothing.
    if (!first?.ident || fed.length === 0 || 'error' in set) continue;
    const key = `${entry.vehicleId}\u0000${ask ? 'replay' : 'live'}`;
    const shape = JSON.stringify(fed);
    const kept = carried.get(key);
    const from =
      usesPrev(set) &&
      kept?.thread === thread &&
      kept.set === shape &&
      kept.after <= first.timestamp
        ? kept
        : undefined;
    units.push({ entry, ident: first.ident, set, key, shape, from });
  }
  const rows = await windowRows(
    units.map(({ entry, ident, set, from }) => ({
      ident,
      from: from?.after ?? (entry.messages[0]?.timestamp as Date),
      after: from !== undefined,
      to: entry.messages.at(-1)?.timestamp as Date,
      fixed: !usesPrev(set),
    })),
  );
  const inputs = await inputsFor(
    units.map((u, i) => ({ ident: u.ident, set: u.set, rows: rows[i] ?? [] })),
  );

  const read = new Map<string, (at: Date) => Values | undefined>();
  for (const [i, unit] of units.entries()) {
    const span = inputs[i] ?? [];
    let values: Values[] | undefined;
    let state: EvalState | undefined;
    if (unit.from) {
      const run = evaluateFrom(unit.set, span, unit.from.state);
      if (run.undecided.every((u) => u.size === 0)) [values, state] = [run.values, unit.from.state];
    }
    if (!values || !state) ({ values, state } = await runSpan(unit.ident, unit.set, span));
    const byTime = new Map(span.map((m, j) => [m.at.getTime(), values[j]]));
    if (unit.from) byTime.set(unit.from.after.getTime(), unit.from.values);
    read.set(unit.entry.vehicleId, (at) => byTime.get(at.getTime()));
    const last = span.at(-1);
    const end = values.at(-1);
    if (usesPrev(unit.set) && last && end)
      carried.set(unit.key, { thread, set: unit.shape, after: last.at, values: end, state });
  }

  return entries.map((entry) => {
    const unit = units.find((u) => u.entry === entry);
    const at = read.get(entry.vehicleId);
    const ignition = unit && idOf(unit.set, 'ignition');
    const mileage = unit && idOf(unit.set, 'mileage');
    return {
      ...entry,
      messages: entry.messages.map((m) => {
        const now = at?.(m.timestamp);
        const km = mileage ? now?.get(mileage) : null;
        return {
          ...m,
          ignition: ignition ? Boolean(now?.get(ignition)) : false,
          mileage: typeof km === 'number' ? km : null,
        };
      }),
    };
  });
}

/**
 * Each unit's newest Mileage reading among these fixes, kept on the unit when it is newer than every
 * fix stored before them: the odometer the unit shows. One statement for the batch.
 */
export async function keepMileage(
  entries: VehicleMessages[],
  prior: Map<string, { at: Date }>,
): Promise<void> {
  const newest = entries.flatMap((entry) => {
    const m = entry.messages.findLast((one) => typeof one.mileage === 'number');
    const before = m && prior.get(m.ident ?? '');
    return m && typeof m.mileage === 'number' && (!before || m.timestamp > before.at)
      ? [{ id: entry.vehicleId, km: m.mileage }]
      : [];
  });
  if (newest.length === 0) return;
  await db.execute(sql`
    update ${vehicle} set mileage_km = n.km
    from jsonb_to_recordset(${JSON.stringify(newest)}::jsonb) as n(id text, km float8)
    where ${vehicle.id} = n.id`);
}
