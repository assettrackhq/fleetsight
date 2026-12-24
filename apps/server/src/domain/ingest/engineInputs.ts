// The ignition and the mileage the interval engine reads off each fix: the unit's Ignition and
// Mileage sensors, evaluated over its stored messages as one pass over its whole history would, so
// the live feed and a recompute read the same values. The sensors the unit's alerts read go the
// same way, into the fix's `rawData`.

import { type SensorDef, signalSensorOf } from '@routly/contract';
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  alertsFor,
  type Span,
  sensorRefs,
  spanKey,
  spans,
  type VehicleMessages,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { columns, db, rowsOf } from '../../db/client.js';
import { type AlertRow, paramKeys, telemetry, vehicle } from '../../db/schema.js';
import {
  type CompiledSet,
  compileSet,
  ENGINE_TYPES,
  type EvalState,
  evaluateFrom,
  feeding,
  type SensorDefs,
  type SensorValue,
  sensorsOf,
  usesPrev,
  withDefaults,
} from '../sensors/index.js';
import type { MessageRow } from './along.js';
import { keepColumns, type Read } from './keepColumns.js';
import { inputsFor, readRows } from './lookBack.js';
import { runSpan } from './seed.js';
import { type Asked, alertReadings, askedOf, carriesHeld, derivedOf } from './sensorReadings.js';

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

export type BaseUnit = {
  entry: VehicleMessages;
  asked: Asked[];
  ident: string;
  set: CompiledSet;
  fed: SensorDef[];
  bare: boolean;
};

type Unit = BaseUnit & { key: string; shape: string; from: Span | undefined };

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

/** The sensors and alerts shared by the live and decision reads of these entries. */
export async function baseUnits(
  entries: VehicleMessages[],
  opts: {
    draft?: Pick<AlertRow, 'enabled' | 'trigger' | 'filters'>[];
    known?: SensorDefs;
    covering?: Map<string, AlertRow[]>;
    engine: boolean;
  },
): Promise<BaseUnit[]> {
  const ids = entries.map((e) => e.vehicleId);
  const [defs, alerts] = await Promise.all([
    opts.known ?? sensorsOf(ids),
    opts.draft
      ? Promise.resolve(new Map<string, AlertRow[]>())
      : opts.covering
        ? Promise.resolve(opts.covering)
        : alertsFor(ids),
  ]);
  const bare = opts.engine
    ? await protocolIgnition(
        ids.filter((id) => !(defs.get(id) ?? []).some((d) => d.type === 'ignition')),
      )
    : new Map<string, SensorDef>();
  const units: BaseUnit[] = [];
  for (const entry of entries) {
    const first = entry.messages[0];
    const all = defs.get(entry.vehicleId) ?? [];
    const own = opts.engine ? bare.get(entry.vehicleId) : undefined;
    const refs = sensorRefs(opts.draft ?? alerts.get(entry.vehicleId) ?? []);
    const asked = opts.engine
      ? askedOf(all, refs)
      : askedOf(all, refs).map((one) => ({ ...one, changed: false }));
    const derived = derivedOf(asked);
    const signal = opts.engine ? signalSensorOf(all)?.id : undefined;
    const fed = opts.engine
      ? [
          ...feeding(all, ENGINE_TYPES, [
            ...asked.map((a) => a.def.id),
            ...(signal ? [signal] : []),
          ]),
          ...derived,
          ...(own ? [own] : []),
        ]
      : [
          ...feeding(
            all,
            [],
            asked.map((a) => a.def.id),
          ),
          ...derived,
        ];
    const set = compileSet(fed);
    // A stored set that does not compile cannot come through the API; it reads nothing.
    if (!first?.ident || fed.length === 0 || 'error' in set) continue;
    units.push({
      entry,
      asked,
      ident: first.ident,
      set,
      fed,
      bare: opts.engine && bare.has(entry.vehicleId),
    });
  }
  return units;
}

/**
 * The entries with each fix's `ignition` and `mileage` taken from the unit's sensors: on when its
 * Ignition sensor reads 1, off when it reads 0 or nothing, and off without one, which then detects
 * trips by speed; the Mileage sensor's value, or null when there is none or it reads nothing.
 * `ask` names the recompute the entries are a chunk of; without one they are the live feed's.
 * `draft` names the alerts whose sensors are read in place of those covering the unit, for a test
 * over history, which reads no span memory and leaves none.
 * `known` is the units' sensors and `covering` their alerts when the caller already read them, and
 * `heardThread` says the chunk is the heard thread's, which keeps a span memory of its own.
 * One statement for the sensors and one for the messages whatever the batch holds, and the
 * parameters beyond the columns only when a formula reads one.
 */
export async function engineInputs(
  entries: VehicleMessages[],
  ask?: string,
  draft?: Pick<AlertRow, 'enabled' | 'trigger' | 'filters'>[],
  known?: SensorDefs,
  covering?: Map<string, AlertRow[]>,
  heardThread = false,
): Promise<VehicleMessages[]> {
  const thread = ask ?? 'live';
  const units: Unit[] = (await baseUnits(entries, { draft, known, covering, engine: true })).map(
    (unit) => {
      const key = spanKey(unit.entry.vehicleId, ask ? (heardThread ? 'heard' : 'replay') : 'live');
      const shape = JSON.stringify(unit.fed);
      const first = unit.entry.messages[0];
      const kept = spans.get(key);
      const from =
        !draft &&
        usesPrev(unit.set) &&
        kept?.thread === thread &&
        kept.set === shape &&
        kept.after <= (first?.timestamp as Date)
          ? kept
          : undefined;
      return { ...unit, key, shape, from };
    },
  );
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
      /// Rows without a fix are read only for an entry that feeds one.
      fixed: !usesPrev(set) && entry.messages.every((m) => m.positionValid),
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
    /// end, and a memory moved back would read everything since again. A late span that carries a held
    /// alarm can change it, so the memory is dropped and the next span reads back.
    if (!draft && usesPrev(unit.set) && last && end) {
      if (!kept || kept.after <= last.at)
        spans.set(unit.key, { thread, set: unit.shape, after: last.at, values: end, state });
      else if (carriesHeld(unit.asked, span)) spans.delete(unit.key);
    }
  }

  const columnsOf = new Map<string, Read>();
  const out = entries.map((entry) => {
    const unit = units.find((u) => u.entry === entry);
    const now = at.get(entry.vehicleId);
    const ignition = unit && idOf(unit.set, 'ignition');
    const mileage = unit && idOf(unit.set, 'mileage');
    const acc = ignition ?? (unit?.set.order.some((d) => d.id === ACC) ? ACC : undefined);
    const signal = signalSensorOf(unit?.set.order ?? [])?.id;
    return {
      ...entry,
      messages: entry.messages.map((m) => {
        const values = now?.(m.timestamp);
        const km = mileage ? values?.get(mileage) : null;
        const rssi = signal ? values?.get(signal) : null;
        columnsOf.set(`${m.ident}\u0000${m.timestamp.getTime()}`, {
          acc: acc ? values?.get(acc) === 1 : undefined,
          /// telemetry.rssi is a NOT NULL int4: a reading it cannot hold leaves the column alone.
          rssi:
            typeof rssi === 'number' && Number.isFinite(rssi) && Math.abs(rssi) < 2 ** 31
              ? Math.round(rssi)
              : undefined,
        });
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
  if (!draft) {
    const write = out
      .filter((e) => {
        const unit = units.find((u) => u.entry.vehicleId === e.vehicleId);
        return (
          unit &&
          (idOf(unit.set, 'ignition') ||
            idOf(unit.set, 'mileage') ||
            signalSensorOf(unit.set.order) ||
            unit.bare)
        );
      })
      .map((e) => ({ ...e, messages: e.messages.filter((m) => m.positionValid) }))
      .filter((e) => e.messages.length > 0);
    await keepColumns(write, columnsOf);
  }
  return out;
}
