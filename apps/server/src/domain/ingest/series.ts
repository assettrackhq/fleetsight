// How a unit's sensors moved over a window, and the raw messages behind it, off the telemetry rows.
// A set that reads prev() has every message, with a fix or without, evaluated before anything is
// thinned, so prev() sees the real message before.
import {
  DIGITAL_TYPES,
  type Message,
  type SensorDef,
  type SensorSeries,
  type SensorType,
} from '@routly/contract';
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
import { compareMoments, type MessageRow, type Moment, namedColumns } from './along.js';
import { usesCaptured } from './capturedInputs.js';
import { capturedWindow } from './capturedPage.js';
import { evaluateMoments } from './evaluateMoments.js';
import { paramsAlong } from './paramsRead.js';
import { unitSource } from './sensors.js';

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
  const unit = await unitSource(id);
  if (!unit) return null;
  const { ident } = unit;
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
  const evaluatedRows = thin ? rows : rows.slice(0, cap);
  const captured = unit.protocol === 'n9m' && set !== null && usesCaptured(set);
  const events =
    (
      await capturedWindow(
        ident,
        new Date(from),
        new Date(to),
        cap + evaluatedRows.length + 1,
        undefined,
        captured,
      )
    ).get(ident) ?? [];
  const all: Moment[] = [...evaluatedRows, ...events].sort(compareMoments);
  if (!thin && !every && all.length > most)
    return { error: `this window holds more than ${most} messages; narrow the window` };
  const evaluated = every ? all.slice(0, cap) : all;
  const params = await paramsAlong(
    ident,
    evaluatedRows.map((k) => k.at),
  );
  const values = await evaluateMoments(ident, set, evaluated, params, {
    bounded,
    captured,
    // Ordinary points keep their original raw projection; N9M evidence is visible in full too.
    columns: captured,
  });
  // Evidence is evaluated before thinning, but only telemetry rows take part in thin() itself.
  // Merge it afterwards so an event-only point cannot disappear from a large chart window.
  let kept = values.filter((_, i) =>
    !thin && !every
      ? i % Math.max(1, Math.ceil(values.length / limits.sensors.chartPoints)) === 0 ||
        i === values.length - 1
      : true,
  );
  if (thin && captured) {
    const extra = (await evaluateMoments(ident, set, events, [], { bounded, captured })).filter(
      (point) =>
        !kept.some((keptPoint) => keptPoint.moment.at.getTime() === point.moment.at.getTime()),
    );
    kept = [...kept, ...extra].sort((a, b) => compareMoments(a.moment, b.moment));
  }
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
    points: kept.map(({ moment, values: at, params }) => ({
      at: moment.at.toISOString(),
      position:
        'captured' in moment
          ? null
          : moment.valid
            ? { latitude: moment.lat, longitude: moment.lon }
            : null,
      values: availableAt(charted, at, isNumber),
      // Raw detail belongs to the event or telemetry row that carried it.
      params,
      alarms: 'captured' in moment ? [] : moment.alarms,
    })),
    ...(every ? { truncated: all.length > cap || rows.length > cap } : {}),
  };
}

/**
 * Every message in a window, oldest first, as it arrived: messages without a fix included, since
 * a device that reports but cannot see the sky is something to see, not to hide.
 */
export async function messagesBetween(id: string, from: number, to: number) {
  const unit = await unitSource(id);
  if (!unit) return null;
  const { ident } = unit;

  const [rows, events] = await Promise.all([
    messageRows(
      and(
        eq(telemetry.ident, ident),
        gte(telemetry.at, new Date(from)),
        lte(telemetry.at, new Date(to)),
      ),
      desc(telemetry.at),
      limits.sensors.messages + 1,
    ),
    capturedWindow(
      ident,
      new Date(from),
      new Date(to),
      limits.sensors.messages + 1,
      undefined,
      unit.protocol === 'n9m',
    ),
  ]);
  // One message asked by its own time gets its address: a whole day would flood the geocoder.
  const one = from === to;
  const page = rows.reverse();
  const capturedRows = events.get(ident) ?? [];
  const momentRows: Moment[] = [...page, ...capturedRows];
  momentRows.sort((a, b) => -compareMoments(a, b));
  const kept = momentRows.slice(0, limits.sensors.messages).reverse();
  const overflow = momentRows.length > limits.sensors.messages;
  const teleKept = kept.filter((r): r is MessageRow => !('captured' in r));
  const params = await paramsAlong(
    ident,
    teleKept.map((r) => r.at),
  );
  const { shown, set } = await unitSet(id);
  const values = await evaluateMoments(ident, set, kept, params, {
    captured: unit.protocol === 'n9m' && set !== null && usesCaptured(set),
  });
  const messages: Message[] = await Promise.all(
    values.map(async ({ moment, values: at, params }): Promise<Message> => {
      if ('captured' in moment)
        return {
          timestamp: moment.at.toISOString(),
          receivedAt: moment.receivedAt.toISOString(),
          kind: moment.captured,
          position: null,
          alarms: [],
          params: moment.params,
          sensors: availableAt(shown, at, isValue),
          ...(one ? { address: null } : {}),
        };
      const r = moment;
      return {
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
        /// The fix is read from its columns, with the server's own word on whether it counts.
        params: { ...params, ...namedColumns(r) },
        sensors: availableAt(shown, at, isValue),
        ...(one ? { address: r.valid ? await addressAt(r.lat, r.lon) : null } : {}),
      };
    }),
  );
  return {
    more: overflow,
    messages: messages.reverse(),
  };
}
