// How a unit's sensors moved over a window, and the raw messages behind it, off the telemetry rows.
// A set that reads prev() has every message, with a fix or without, evaluated before anything is
// thinned, so prev() sees the real message before.
import {
  DIGITAL_TYPES,
  type Message,
  type SensorDef,
  type SensorSeries,
  type SensorType,
} from '@fleetsight-core/contract';
import { and, asc, desc, eq, gte, lte, type SQL, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { paramKeys, telemetry } from '../../db/schema.js';
import { addressAt } from '../core/index.js';
import {
  type CompiledSet,
  compileSet,
  type SensorValue,
  sensorsOf,
  usesPrev,
} from '../sensors/index.js';
import { inputsOf, type MessageRow, namedColumns } from './along.js';
import { inputsFor } from './lookBack.js';
import { paramsAlong } from './paramsRead.js';
import { evaluateSpan } from './seed.js';
import { identOf } from './sensors.js';

const { keysId: _, ...fields } = columns(telemetry);

/** The unit's messages with the key set each carried. */
const messageRows = (where: SQL | undefined, order: SQL, limit: number): Promise<MessageRow[]> =>
  db
    .select({ ...fields, keys: paramKeys.keys })
    .from(telemetry)
    .leftJoin(paramKeys, eq(paramKeys.id, telemetry.keysId))
    .where(where)
    .orderBy(order)
    .limit(limit);

/// A stored set that does not compile cannot come through the API; it reads nothing.
async function unitSet(id: string): Promise<{ shown: SensorDef[]; set: CompiledSet | null }> {
  const all = (await sensorsOf([id])).get(id) ?? [];
  const set = compileSet(all);
  return { shown: all.filter((d) => d.shown), set: 'error' in set ? null : set };
}

const availableAt = <T extends SensorValue>(
  defs: SensorDef[],
  at: Map<string, SensorValue> | undefined,
  keep: (v: SensorValue) => v is T,
): Record<string, T> => {
  const out: Record<string, T> = {};
  for (const d of defs) {
    const v = at?.get(d.id) ?? null;
    if (keep(v)) out[d.id] = v;
  }
  return out;
};
const isNumber = (v: SensorValue): v is number => typeof v === 'number';
const isValue = (v: SensorValue): v is number | string => v !== null;

/**
 * Every nth message in the window by time, keeping the last, so a month still draws its shape and
 * a window without a fix still draws its values: numbered in SQL, so a month is never read whole
 * into memory. Only the kept rows take their key set.
 */
async function thinned(window: SQL | undefined): Promise<MessageRow[]> {
  const numbered = db
    .select({
      ...fields,
      keysId: telemetry.keysId,
      n: sql<number>`row_number() over (order by ${telemetry.at})`.as('n'),
      found: sql<number>`count(*) over ()`.as('found'),
    })
    .from(telemetry)
    .where(window)
    .as('numbered');
  const { n: _n, found: _found, keysId: _k, ...kept } = numbered._.selectedFields;
  const points = limits.sensors.chartPoints;
  const step = sql`greatest(1, (${numbered.found} + ${points} - 1) / ${points})`;
  return await db
    .select({ ...kept, keys: paramKeys.keys })
    .from(numbered)
    .leftJoin(paramKeys, eq(paramKeys.id, numbered.keysId))
    .where(sql`(${numbered.n} - 1) % ${step} = 0 or ${numbered.n} = ${numbered.found}`)
    .orderBy(asc(numbered.at));
}

/// The window's messages oldest first, up to `limit`, each with its key set: the unit's sets are
/// read once and shared, not joined onto every row.
async function windowRows(ident: string, window: SQL | undefined, limit: number) {
  const rows = await db
    .select(columns(telemetry))
    .from(telemetry)
    .where(window)
    .orderBy(asc(telemetry.at))
    .limit(limit);
  const sets = new Map(
    (
      await db
        .select({ id: paramKeys.id, keys: paramKeys.keys })
        .from(paramKeys)
        .where(eq(paramKeys.ident, ident))
    ).map((k) => [k.id, k.keys]),
  );
  return rows.map(
    ({ keysId, ...row }): MessageRow => ({
      ...row,
      keys: keysId === null ? null : (sets.get(keysId) ?? null),
    }),
  );
}

/**
 * The window thinned for a chart, or with `every` each message up to `limits.sensors.exportPoints`,
 * the oldest first, and `truncated` saying whether the window held more. A set with no prev() gives
 * each message a value from that message alone, so the chart thins first and evaluates what it
 * keeps. One with prev() evaluates every message first, and a window holding more than
 * `limits.sensors.evaluateMessages` of them is refused rather than thinned first. A message without
 * a fix is a point with no position. `bounded`, for a public link, reads a prev() value only the
 * unit's whole history decides as missing rather than replay it from the first message.
 */
export async function sensorSeries(
  id: string,
  from: number,
  to: number,
  every = false,
  { bounded = false } = {},
): Promise<SensorSeries | { error: string } | null> {
  const ident = await identOf(id);
  if (!ident) return null;
  const most = limits.sensors.evaluateMessages;
  const cap = every ? limits.sensors.exportPoints : most;
  const { shown, set } = await unitSet(id);
  const thin = !every && !(set && usesPrev(set));

  const window = and(
    eq(telemetry.ident, ident),
    gte(telemetry.at, new Date(from)),
    lte(telemetry.at, new Date(to)),
  );
  // One past the cap, to know the window held more.
  const rows = thin ? await thinned(window) : await windowRows(ident, window, cap + 1);
  if (!thin && !every && rows.length > most)
    return { error: `this window holds more than ${most} messages; narrow the window` };
  const evaluated = thin ? rows : rows.slice(0, cap);
  const [inputs = []] = set ? await inputsFor([{ ident, set, rows: evaluated }]) : [];
  const values = set ? await evaluateSpan(ident, set, inputs, { bounded }) : [];

  const all = evaluated.map((row, i) => ({ row, at: values[i] }));
  // Every nth point, keeping the last, as `thinned` chooses them.
  const step = thin || every ? 1 : Math.max(1, Math.ceil(all.length / limits.sensors.chartPoints));
  const kept = all.filter((_, i) => i % step === 0 || i === all.length - 1);
  const params = await paramsAlong(
    ident,
    kept.map((k) => k.row.at),
  );
  const charted = shown.filter((d) => d.type !== 'driver');

  return {
    sensors: charted.map((d) => ({
      key: d.id,
      label: d.name,
      unit: d.unit,
      type: d.type,
      icon: d.icon,
      digital: DIGITAL_TYPES.includes(d.type as SensorType),
    })),
    points: kept.map(({ row, at }, i) => ({
      at: row.at.toISOString(),
      position: row.valid ? { latitude: row.lat, longitude: row.lon } : null,
      values: availableAt(charted, at, isNumber),
      // Everything else the device reports, as in force at this point.
      params: params[i] ?? {},
      alarms: row.alarms,
    })),
    ...(every ? { truncated: rows.length > cap } : {}),
  };
}

/**
 * Every message in a window, newest first, as it arrived: messages without a fix included, since
 * a device that reports but cannot see the sky is something to see, not to hide.
 */
export async function messagesBetween(id: string, from: number, to: number) {
  const ident = await identOf(id);
  if (!ident) return null;

  const rows = await messageRows(
    and(
      eq(telemetry.ident, ident),
      gte(telemetry.at, new Date(from)),
      lte(telemetry.at, new Date(to)),
    ),
    desc(telemetry.at),
    limits.sensors.messages + 1,
  );
  // One message asked by its own time gets its address: a whole day would flood the geocoder.
  const one = from === to;
  const page = rows.slice(0, limits.sensors.messages).reverse();
  const params = await paramsAlong(
    ident,
    page.map((r) => r.at),
  );
  const { shown, set } = await unitSet(id);
  const values = set ? await evaluateSpan(ident, set, inputsOf(page, params)) : [];
  const messages: Message[] = await Promise.all(
    page.map(async (r, i) => ({
      timestamp: r.at.toISOString(),
      receivedAt: r.receivedAt?.toISOString() ?? null,
      kind: r.kind,
      position: {
        latitude: r.lat,
        longitude: r.lon,
        altitude: r.altitudeM,
        speed: r.speedKmh,
        direction: r.headingDeg,
        satellites: r.satellites,
      },
      alarms: r.alarms,
      /// The four the server keeps columns for are read from them: what each message said,
      /// with the server's own word on whether its fix counts.
      params: { ...params[i], ...namedColumns(r) },
      sensors: availableAt(shown, values[i], isValue),
      ...(one ? { address: r.valid ? await addressAt(r.lat, r.lon) : null } : {}),
    })),
  );
  return { more: rows.length > limits.sensors.messages, messages: messages.reverse() };
}
