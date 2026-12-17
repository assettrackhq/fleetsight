// The ignition and the mileage the interval engine reads off each fix: the unit's Ignition and
// Mileage sensors, evaluated over its stored messages as one pass over its whole history would, so
// the live feed and a recompute read the same values. The sensors the unit's alerts read go the
// same way, into the fix's `rawData`.

import { type SensorDef, type SensorType, SINGLE_TYPES } from '@fleetsight/contract';
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  alertsFor,
  changeKey,
  type Span,
  sensorKey,
  sensorRefs,
  spanKey,
  spans,
  type VehicleMessages,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { columns, db, rowsOf } from '../../db/client.js';
import { type AlertRow, paramKeys, telemetry, vehicle } from '../../db/schema.js';
import { NAMED } from '../core/index.js';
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
  withDefaults,
} from '../sensors/index.js';
import type { MessageRow } from './along.js';
import { inputsFor, readRows } from './lookBack.js';
import { runSpan } from './seed.js';

type Values = Map<string, SensorValue>;

const { keysId: _, ...fields } = columns(telemetry);

/// Each window's stored messages from `from` to `to`, oldest first, in one statement; with `fixed`,
/// only those with a fix.
export async function windowRows(
  windows: { from: Date; to: Date; ident: string; fixed: boolean }[],
): Promise<MessageRow[][]> {
  if (windows.length === 0) return [];
  const asked = db
    .select({
      i: sql<number>`w.i`.as('w_i'),
      ident: sql<string>`w.ident`.as('w_ident'),
      from: sql`w.from_at`.as('w_from'),
      to: sql`w.to_at`.as('w_to'),
      fixed: sql<boolean>`w.fixed`.as('w_fixed'),
    })
    .from(
      sql`jsonb_to_recordset(${JSON.stringify(
        windows.map((w, i) => ({ ...w, i, from_at: w.from, to_at: w.to })),
      )}::jsonb) as w(i int, ident text, from_at timestamptz, to_at timestamptz, fixed boolean)`,
    )
    .as('asked');
  const rows = await db
    .select({ i: asked.i, ...fields, keys: paramKeys.keys })
    .from(asked)
    .innerJoin(
      telemetry,
      and(
        eq(telemetry.ident, asked.ident),
        sql`${telemetry.at} >= ${asked.from}`,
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

/// A sensor an alert reads on this unit, and whether it asks for its change.
export type Asked = { ref: string; def: SensorDef; changed: boolean };

/// The sensor an alert names: by its name, or by a type the unit holds one of. A name with `]` in
/// it cannot be written as `$[name]` and is left unread rather than break the unit's set.
export function askedOf(defs: SensorDef[], refs: { ref: string; changed: boolean }[]): Asked[] {
  return refs.flatMap(({ ref, changed }) => {
    const def =
      defs.find((d) => d.name === ref) ??
      (SINGLE_TYPES.includes(ref as SensorType) ? defs.find((d) => d.type === ref) : undefined);
    return def && !def.name.includes(']') ? [{ ref, def, changed }] : [];
  });
}

export const changeId = (def: SensorDef) => `change:${def.id}`;

/// A sensor's change since the last message it had a value on, as one more sensor of the set.
export const changeOf = (def: SensorDef): SensorDef => ({
  ...def,
  id: changeId(def),
  name: `change:${def.name}`,
  type: 'custom',
  formula: `$[${def.name}] - prev($[${def.name}])`,
  calibration: [],
  min: null,
  max: null,
  validator: null,
  digital: null,
  intervals: [],
  unavailable: null,
  channel: null,
});

/// What a fix's `rawData` gains: each asked sensor's value, and its change where asked.
export const alertReadings = (asked: Asked[], values: Values | undefined) =>
  Object.fromEntries(
    asked.flatMap(({ ref, def, changed }) => [
      [sensorKey(ref), values?.get(def.id) ?? null],
      ...(changed ? [[changeKey(ref), values?.get(changeId(def)) ?? null]] : []),
    ]),
  );

interface Unit {
  entry: VehicleMessages;
  asked: Asked[];
  ident: string;
  set: CompiledSet;
  key: string;
  shape: string;
  from: Span | undefined;
}

const lastOf = (u: { entry: VehicleMessages }) => u.entry.messages.at(-1)?.timestamp as Date;

const idOf = (set: CompiledSet, type: string) => set.order.find((d) => d.type === type)?.id;

/// Read for telemetry's `acc` alone, which the board reads, by a unit with no Ignition sensor.
const ACC = 'ignition#protocol';

/// The Ignition of each unit's protocol, for the units among `ids` with no Ignition sensor.
async function protocolIgnition(ids: string[]): Promise<Map<string, SensorDef>> {
  if (ids.length === 0) return new Map();
  const rows = await rowsOf<{ id: string; formula: string }>(sql`
    select v.id, d.formula from ${vehicle} v,
      app.default_sensors(coalesce(v.protocol, v.expected_protocol)) d
    where d.type = 'ignition' and v.id in (${sql.join(
      ids.map((i) => sql`${i}`),
      sql`, `,
    )})`);
  return new Map(
    rows.map((r) => [
      r.id,
      withDefaults({ id: ACC, name: ACC, type: 'customDigital', formula: r.formula }),
    ]),
  );
}

/**
 * The entries with each fix's `ignition` and `mileage` taken from the unit's sensors: on when its
 * Ignition sensor reads 1, off when it reads 0 or nothing, and off without one, which then detects
 * trips by speed; the Mileage sensor's value, or null when there is none or it reads nothing.
 * `ask` names the recompute the entries are a chunk of; without one they are the live feed's.
 * `draft` names the alerts whose sensors are read in place of those covering the unit, for a test
 * over history, which reads no span memory and leaves none.
 * One statement for the sensors and one for the messages whatever the batch holds, and the
 * parameters beyond the columns only when a formula reads one.
 */
export async function engineInputs(
  entries: VehicleMessages[],
  ask?: string,
  draft?: Pick<AlertRow, 'trigger'>[],
): Promise<VehicleMessages[]> {
  const thread = ask ?? 'live';
  const ids = entries.map((e) => e.vehicleId);
  const [defs, alerts] = await Promise.all([
    sensorsOf(ids),
    draft ? new Map<string, AlertRow[]>() : alertsFor(ids),
  ]);
  const bare = await protocolIgnition(
    ids.filter((id) => !(defs.get(id) ?? []).some((d) => d.type === 'ignition')),
  );
  const units: Unit[] = [];
  for (const entry of entries) {
    const first = entry.messages[0];
    const all = defs.get(entry.vehicleId) ?? [];
    const own = bare.get(entry.vehicleId);
    const asked = askedOf(all, sensorRefs(draft ?? alerts.get(entry.vehicleId) ?? []));
    const changes = new Map(asked.filter((a) => a.changed).map((a) => [a.def.id, changeOf(a.def)]));
    const fed = [
      ...feeding(
        all,
        ENGINE_TYPES,
        asked.map((a) => a.def.id),
      ),
      ...changes.values(),
      ...(own ? [own] : []),
    ];
    const set = compileSet(fed);
    // A stored set that does not compile cannot come through the API; it reads nothing.
    if (!first?.ident || fed.length === 0 || 'error' in set) continue;
    const key = spanKey(entry.vehicleId, ask ? 'replay' : 'live');
    const shape = JSON.stringify(fed);
    const kept = spans.get(key);
    // shortcut: each chunk's prev() starts from its window's look-back, as a first span does;
    // carry a test span if chunk edges ever show wrong changes.
    const from =
      !draft &&
      usesPrev(set) &&
      kept?.thread === thread &&
      kept.set === shape &&
      kept.after <= first.timestamp
        ? kept
        : undefined;
    units.push({ entry, asked, ident: first.ident, set, key, shape, from });
  }
  /// What a memory has not seen is read forward from it a page at a time; a page that does not reach
  /// the span's end means it fell too far behind, and the span is read as a first one is.
  const most = limits.sensors.lookBackPageMost;
  const carried = units.filter((u) => u.from);
  const since =
    carried.length === 0
      ? new Map<string, MessageRow[]>()
      : await readRows(
          carried.map((u) => ({ ident: u.ident, bound: u.from?.after ?? null })),
          most,
          true,
        );
  for (const u of carried) {
    const page = since.get(u.ident) ?? [];
    if (page.length === most && (page.at(-1)?.at ?? 0) < lastOf(u)) u.from = undefined;
  }
  const fresh = units.filter((u) => !u.from);
  const read = await windowRows(
    fresh.map(({ entry, ident, set }) => ({
      ident,
      from: entry.messages[0]?.timestamp as Date,
      to: lastOf({ entry }),
      fixed: !usesPrev(set),
    })),
  );
  const rows = units.map((u) =>
    u.from
      ? (since.get(u.ident) ?? []).filter((r) => r.at <= lastOf(u))
      : (read[fresh.indexOf(u)] ?? []),
  );
  const inputs = await inputsFor(
    units.map((u, i) => ({ ident: u.ident, set: u.set, rows: rows[i] ?? [] })),
  );

  const at = new Map<string, (at: Date) => Values | undefined>();
  for (const [i, unit] of units.entries()) {
    const span = inputs[i] ?? [];
    let values: Values[] | undefined;
    let state: EvalState | undefined;
    if (unit.from) {
      /// On a copy: the memory moves only with a run that ends, and is stored below.
      const from = structuredClone(unit.from.state);
      const run = evaluateFrom(unit.set, span, from);
      if (run.undecided.every((u) => u.size === 0)) [values, state] = [run.values, from];
    }
    if (!values || !state) ({ values, state } = await runSpan(unit.ident, unit.set, span));
    const byTime = new Map(span.map((m, j) => [m.at.getTime(), values[j]]));
    if (unit.from) byTime.set(unit.from.after.getTime(), unit.from.values);
    at.set(unit.entry.vehicleId, (when) => byTime.get(when.getTime()));
    const last = span.at(-1);
    const end = values.at(-1);
    const kept = spans.get(unit.key);
    /// A late span leaves a later memory in place: what it read changed nothing after that memory's
    /// end, and a memory moved back would read everything since again.
    if (!draft && usesPrev(unit.set) && last && end && !(kept && kept.after > last.at))
      spans.set(unit.key, { thread, set: unit.shape, after: last.at, values: end, state });
  }

  const accOf = new Map<string, boolean>();
  const out = entries.map((entry) => {
    const unit = units.find((u) => u.entry === entry);
    const now = at.get(entry.vehicleId);
    const ignition = unit && idOf(unit.set, 'ignition');
    const mileage = unit && idOf(unit.set, 'mileage');
    const acc = ignition ?? (unit?.set.order.some((d) => d.id === ACC) ? ACC : undefined);
    return {
      ...entry,
      messages: entry.messages.map((m) => {
        const values = now?.(m.timestamp);
        const km = mileage ? values?.get(mileage) : null;
        if (acc) accOf.set(`${m.ident}\u0000${m.timestamp.getTime()}`, values?.get(acc) === 1);
        return {
          ...m,
          ignition: ignition ? values?.get(ignition) === 1 : false,
          /// A counter at zero is a unit that sent none.
          mileage: typeof km === 'number' && km > 0 ? km : null,
          rawData: unit?.asked.length
            ? { ...m.rawData, ...alertReadings(unit.asked, values) }
            : m.rawData,
        };
      }),
    };
  });
  if (!draft)
    await keepColumns(
      out.filter((e) => {
        const set = units.find((u) => u.entry.vehicleId === e.vehicleId)?.set;
        return set && (idOf(set, 'ignition') || idOf(set, 'mileage') || bare.has(e.vehicleId));
      }),
      accOf,
    );
  return out;
}

/**
 * Writes what the Ignition (else the protocol's, `ACC`) and Mileage sensors read into telemetry's
 * `acc` and `odometer_km`, which the board and `telemetry_driving` read, and the newest fix's
 * ignition and odometer, when above 0, onto the unit's row, which the fleet report reads when the
 * Mileage sensor has no reading. A column a message's key set names the old way (or that has no key set) holds what the device sent,
 * the only copy the sensors read it from, and is left as it is.
 */
async function keepColumns(entries: VehicleMessages[], accOf: Map<string, boolean>): Promise<void> {
  const rows = entries.flatMap((e) =>
    e.messages.map((m) => ({
      ident: m.ident,
      at: m.timestamp.toISOString(),
      acc: accOf.get(`${m.ident}\u0000${m.timestamp.getTime()}`) ?? false,
      km: m.mileage ?? 0,
    })),
  );
  if (rows.length === 0) return;
  const sent = (key: string) => sql`(t.keys_id is null or ${key} = any(k.keys))`;
  await db.execute(sql`
    with n as (
      select n.ident, n.at,
        case when ${sent(NAMED.ignition)} then t.acc else n.acc end as acc,
        case when ${sent(NAMED.mileage)} then t.odometer_km else n.km end as km
      from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as n(ident text, at timestamptz, acc boolean, km float8)
      join ${telemetry} t on t.ident = n.ident and t.at = n.at
      left join ${paramKeys} k on k.id = t.keys_id)
    update ${telemetry} t set acc = n.acc, odometer_km = n.km from n
    where t.ident = n.ident and t.at = n.at and (t.acc, t.odometer_km) is distinct from (n.acc, n.km)`);
  const idents = [...new Set(rows.map((r) => r.ident))];
  await db.execute(sql`
    update ${vehicle} v set acc = coalesce((select t.acc from ${telemetry} t
      where t.ident = v.ident and t.valid order by t.at desc limit 1), v.acc),
    odometer_km = coalesce((select case when t.odometer_km > 0 then t.odometer_km end from ${telemetry} t
      where t.ident = v.ident and t.valid order by t.at desc limit 1), v.odometer_km)
    where v.ident in (${sql.join(
      idents.map((i) => sql`${i}`),
      sql`, `,
    )})`);
}
