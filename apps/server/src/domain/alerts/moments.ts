// Moments as firings: an event received, and a camera-health reason beginning or clearing. Each is
// matched against the alerts covering its unit and their filters at the moment's own time, then
// written by the same rules as an engine transition, keyed by the row or onset it comes from so a
// re-paid batch fires nothing twice.
import {
  type AlertFilter,
  type CameraHealthReason,
  type CameraReason,
  cameraHealthOf,
  localAt,
  MINUTES_PER_DAY,
} from '@routly/contract';
import { and, eq, inArray, isNull, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { compile } from 'fleet-telematics-engine';
import { alertExpression, alertsFor, placeIds } from '../../adapters/engine/index.js';
import { DAY_MS, MINUTE_MS, SECOND_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { type AlertRow, alert, alertFiring, type Vehicle, vehicle } from '../../db/schema.js';
import { installZone, type RunSettings } from '../settings/index.js';
import { type Firing, writeFirings } from './fire.js';
import { type PlaceContext, placeContext, zoneAt } from './places.js';

/// Times as ISO strings: a moment waits on a batch's queue row as JSON until it is fired.
export type Moment =
  | {
      kind: 'event';
      id: string;
      vehicleId: string;
      at: string;
      type: string;
      channel: number | null;
      speedKmh: number | null;
      lat: number | null;
      lon: number | null;
    }
  | {
      kind: 'camera';
      vehicleId: string;
      edge: 'start' | 'end';
      reason: CameraReason;
      channel: number | null;
      onset: string;
      at: string;
      heard?: string;
    };

/// What the unit read at a time, by the names an alert's expression reads: `speed`, and
/// `sensor:<ref>` and `change:<ref>` for each sensor asked; with `fix`, also `lat` and `lon`.
/// `fix` false leaves the nearest fix unread.
export type StateAt = (
  vehicleId: string,
  at: Date,
  refs: { ref: string; changed: boolean }[],
  fix: boolean,
) => Promise<Record<string, number | string | null>>;

type Camera = Extract<Moment, { kind: 'camera' }>;
type Facts = Parameters<typeof cameraHealthOf>[0];
const name = (r: { code: string; channel: number | null }) => `${r.code}:${r.channel ?? ''}`;

/// The units' rows as camera status reads them, by id.
export async function cameraRows(ids: string[]): Promise<Map<string, Vehicle>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select(columns(vehicle)).from(vehicle).where(inArray(vehicle.id, ids));
  return new Map(rows.map((row) => [row.id, row as Vehicle]));
}

/// When a reason cleared, from what the unit's row says of its new state; `fallback` otherwise.
function clearedAt(code: CameraReason, row: Vehicle, fallback: Date): Date {
  if (code === 'offline') return row.lastActiveAt ?? row.lastSeenAt ?? fallback;
  if (code === 'storage')
    return (row.sensorSd !== null ? row.sensorSdSince : row.cameraSdSince) ?? fallback;
  if (code === 'lens_covered' && !row.sensorCovered) return row.cameraObstructedSince ?? fallback;
  return fallback;
}

/**
 * The reasons that began and cleared between each unit's row `before` and `after`, as the camera
 * status reads them: from a unit's sensors where it has them, from its camera's notices where not,
 * so one onset is one moment whichever said it. A start is dated at its onset, an end when its
 * reason cleared; `heard` says when the server could first know, where that is later. A unit without
 * a camera has no reasons: `cameraless` ends what was open.
 */
export function cameraMoments(
  before: Map<string, Facts>,
  after: Vehicle[],
  fallback: (row: Vehicle, reason: CameraHealthReason) => Date,
  heard?: (row: Vehicle, at: Date) => Date,
): Camera[] {
  const out: Camera[] = [];
  for (const row of after) {
    const was = before.get(row.id);
    if (!was || row.cameraChannels === null) continue;
    const then = cameraHealthOf(was).reasons;
    const now = cameraHealthOf(row).reasons;
    const push = (r: CameraHealthReason, edge: Camera['edge'], at: Date) => {
      if (!r.since) return;
      const known = heard?.(row, at);
      out.push({
        kind: 'camera',
        vehicleId: row.id,
        edge,
        reason: r.code,
        channel: r.channel,
        onset: r.since,
        at: at.toISOString(),
        ...(known && known > at ? { heard: known.toISOString() } : {}),
      });
    };
    for (const r of now)
      if (!then.some((t) => name(t) === name(r))) push(r, 'start', new Date(r.since ?? 0));
    for (const r of then)
      if (!now.some((t) => name(t) === name(r)))
        push(r, 'end', clearedAt(r.code, row, fallback(row, r)));
  }
  return out;
}

/**
 * The ends of camera alerts still open on units that have no camera any more, at `now`: whichever
 * way a unit lost it, no reason of its clears again. A start with its end told is not found again.
 */
export async function cameraless(now: Date): Promise<Camera[]> {
  const ends = alias(alertFiring, 'ends');
  const open = await db
    .selectDistinct({
      vehicleId: vehicle.id,
      reason: sql<CameraReason>`${alertFiring.trigger} ->> 'reason'`,
      channel: sql<number | null>`${alertFiring.trigger} -> 'channel'`,
      onset: sql<string>`${alertFiring.trigger} ->> 'since'`,
    })
    .from(alertFiring)
    .innerJoin(vehicle, and(eq(vehicle.id, alertFiring.vehicleId), isNull(vehicle.cameraChannels)))
    .innerJoin(alert, and(eq(alert.id, alertFiring.alertId), alert.enabled))
    .where(
      and(
        eq(alertFiring.edge, 'start'),
        sql`${alert.trigger} ->> 'kind' = 'camera'`,
        sql`${alert.edges} @> '["end"]'`,
        notExists(
          db
            .select({ one: sql`1` })
            .from(ends)
            .where(
              and(
                eq(ends.alertId, alertFiring.alertId),
                eq(ends.vehicleId, alertFiring.vehicleId),
                eq(ends.edge, 'end'),
                sql`${ends.trigger} -> 'reason' = ${alertFiring.trigger} -> 'reason'`,
                sql`${ends.trigger} -> 'channel' = ${alertFiring.trigger} -> 'channel'`,
                sql`${ends.at} >= ${alertFiring.at}`,
              ),
            ),
        ),
      ),
    );
  return open.map((one) => ({ kind: 'camera', edge: 'end', at: now.toISOString(), ...one }));
}

/// Whether a schedule holds at `ms` in `zone`: on the moment's own weekday, its end exclusive.
function inSchedule(one: Extract<AlertFilter, { kind: 'schedule' }>, ms: number, zone: string) {
  const local = localAt(ms, zone);
  const minute =
    Math.floor((((ms + local.offset) % DAY_MS) + DAY_MS) / MINUTE_MS) % MINUTES_PER_DAY;
  const clock = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  const [from, to] = [clock(one.from), clock(one.to)];
  const within = from < to ? minute >= from && minute < to : minute >= from || minute < to;
  if (!one.inside) return !within;
  return one.days.includes(local.weekday === 0 ? 7 : local.weekday) && within;
}

/// Whether the alert's trigger hears the moment: its event type and channel, or its camera reason.
export const matches = (row: Pick<AlertRow, 'trigger'>, moment: Moment) => {
  const trigger = row.trigger;
  if (moment.kind === 'event')
    return (
      trigger.kind === 'event' &&
      trigger.types.includes(moment.type) &&
      (trigger.channel === undefined || trigger.channel === moment.channel)
    );
  return trigger.kind === 'camera' && trigger.reasons.includes(moment.reason);
};

/// The id the firing key is made from: the event's row, or the unit, reason and onset.
const idOf = (moment: Moment) =>
  moment.kind === 'event'
    ? `event:${moment.id}`
    : `camera:${moment.vehicleId}:${moment.reason}${moment.channel === null ? '' : `:${moment.channel}`}:${moment.onset}${moment.edge === 'end' ? ':end' : ''}`;

/// `zone` is the zone an inside zone filter found the moment in.
function firingOf(row: Pick<AlertRow, 'id'>, moment: Moment, zone?: string): Firing {
  const timestamp = new Date(moment.at);
  const where = zone === undefined ? {} : { zone };
  if (moment.kind === 'event')
    return {
      t: { id: idOf(moment), type: 'moment', vehicleId: moment.vehicleId, timestamp, data: {} },
      alertId: row.id,
      edge: 'start',
      origin: { kind: 'event', eventId: moment.id },
      trigger: {
        eventId: moment.id,
        type: moment.type,
        channel: moment.channel,
        lat: moment.lat,
        lon: moment.lon,
        speed: moment.speedKmh,
        ...where,
      },
    };
  const duration = Math.round((timestamp.getTime() - Date.parse(moment.onset)) / SECOND_MS);
  return {
    t: {
      id: idOf(moment),
      type: 'moment',
      vehicleId: moment.vehicleId,
      timestamp,
      data: moment.edge === 'end' ? { duration } : {},
    },
    alertId: row.id,
    edge: moment.edge,
    trigger: {
      reason: moment.reason,
      channel: moment.channel,
      since: moment.onset,
      ...(moment.edge === 'end' ? { duration } : {}),
      ...where,
    },
    ...(moment.heard ? { heard: new Date(moment.heard) } : {}),
    ...(moment.edge === 'end' ? { pairs: { reason: moment.reason, channel: moment.channel } } : {}),
  };
}

type Hearing = Pick<AlertRow, 'id' | 'trigger' | 'edges' | 'filters'>;

/**
 * The firings the moments make for the alerts `covering` each unit. A filter is checked at the
 * moment's time: a schedule in the install's zone, a speed or a sensor at what the unit read then
 * (an event's own speed where it carries one), a zone at the moment's position (an event's own, or
 * the fix nearest it), which a moment with neither holds on neither side. An end follows its
 * start, so filters decide it only for an alert that acts on the end alone. `only` narrows the
 * alerts heard to those ids.
 */
export async function momentFirings(
  covering: Map<string, Hearing[]>,
  moments: Moment[],
  stateAt: StateAt,
  only?: string[],
  run?: RunSettings,
): Promise<Firing[]> {
  let zone: string | undefined = run?.timezone;
  let places: PlaceContext | undefined;
  const firings: Firing[] = [];
  for (const moment of moments) {
    const at = new Date(moment.at);
    const edge = moment.kind === 'event' ? 'start' : moment.edge;
    const own = moment.kind === 'event' ? moment.speedKmh : null;
    const heard = (covering.get(moment.vehicleId) ?? [])
      .filter(
        (row) =>
          (!only || only.includes(row.id)) && matches(row, moment) && row.edges.includes(edge),
      )
      .map((row) => ({
        row,
        filters: edge === 'start' || !row.edges.includes('start') ? row.filters : [],
      }));
    /// What the unit read then, once for every alert that hears the moment.
    const states = heard.flatMap(({ filters }) => filters);
    const refs = [
      ...new Map(
        states.flatMap((one) =>
          one.kind === 'sensor'
            ? [
                [
                  `${one.sensor}:${one.test === 'changed'}`,
                  { ref: one.sensor, changed: one.test === 'changed' },
                ],
              ]
            : [],
        ),
      ).values(),
    ];
    const placed = moment.kind === 'event' && moment.lat !== null && moment.lon !== null;
    const fix =
      (own === null && states.some((one) => one.kind === 'speed')) ||
      (!placed && states.some((one) => one.kind === 'zone'));
    const values: Record<string, number | string | null> = {
      ...(refs.length > 0 || fix ? await stateAt(moment.vehicleId, at, refs, fix) : {}),
      ...(own === null ? {} : { speed: own }),
    };
    const [lat, lon] = placed ? [moment.lat, moment.lon] : [values.lat, values.lon];
    /// The zone an inside zone filter found, for the firing to name.
    let found: string | undefined;
    const holds = async (one: AlertFilter) => {
      if (one.kind === 'zone') {
        if (typeof lat !== 'number' || typeof lon !== 'number') return false;
        places ??= await placeContext();
        const inZone = zoneAt(lat, lon, placeIds(one, places.members), places);
        if (one.inside && inZone) found = inZone.name;
        return one.inside ? inZone !== undefined : inZone === undefined;
      }
      if (one.kind !== 'schedule')
        return compile(alertExpression(one) ?? 'false', 'selector').test({
          sensor: (key) => values[key] ?? null,
        });
      zone ??= await installZone();
      return inSchedule(one, at.getTime(), zone);
    };
    for (const { row, filters } of heard) {
      let held = true;
      found = undefined;
      for (const one of filters) if (held) held = await holds(one);
      if (held) firings.push(firingOf(row, moment, found));
    }
  }
  return firings;
}

/// Writes the firings the moments make, as `momentFirings` finds them; answers how many were new.
/// `checkReceivedAt` is false for events ingest has just stored, true for old stored ones.
export async function fireMoments(
  moments: Moment[],
  now: Date,
  stateAt: StateAt,
  only?: string[],
  checkReceivedAt = true,
  run?: RunSettings,
) {
  if (moments.length === 0) return 0;
  const covering = await alertsFor([...new Set(moments.map((one) => one.vehicleId))]);
  return await writeFirings(
    await momentFirings(covering, moments, stateAt, only, run),
    now,
    undefined,
    undefined,
    checkReceivedAt,
    undefined,
    run,
  );
}
