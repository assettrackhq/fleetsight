// What the fixtures cannot hold flat: filtering, paging and the per-unit series.
// Computed on every call, because a screen asks for a window, not for the whole table.

import type {
  Comment,
  DataUsage,
  EventRow,
  SdClip,
  SensorSeries,
  TrackPoint,
  Trip,
  Unit,
} from '@/api';
import { DAY, driverAt, events, HOUR, MIN, pick, STREETS, scopeIds, users, ymd } from './fixtures';
import { cornersBetween, legOf, pointOn, roundOf, spotOn } from './roads';
import { SERIES_SENSORS } from './sensors';

export function page<T>(
  rows: T[],
  query: URLSearchParams,
  key: string,
  fallback = 25,
): Record<string, unknown> {
  const size = Number(query.get('pageSize') ?? fallback);
  const at = Number(query.get('page') ?? '1');
  return {
    [key]: rows.slice((at - 1) * size, at * size),
    total: rows.length,
    page: at,
    pageSize: size,
  };
}

/** A bound as the server reads it: epoch milliseconds, a whole day, or an ISO moment, as ISO. */
export function bound(raw: string | null, end: boolean): string {
  if (!raw) return '';
  if (/^\d+$/.test(raw)) return new Date(Number(raw)).toISOString();
  // shortcut: a day is taken in UTC, not the install's zone; enough for the demo fleet.
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw}T${end ? '23:59:59.999' : '00:00:00.000'}Z`;
  return raw;
}

export function matchEvents(query: URLSearchParams): EventRow[] {
  const q = (query.get('q') ?? '').toLowerCase();
  const type = query.get('type');
  const severity = query.get('severity');
  const unit = query.get('unit');
  const many = unitsOf(query);
  const review = query.get('review');
  const assignee = query.get('assignee');
  const from = bound(query.get('from'), false);
  const to = bound(query.get('to'), true);
  return events.filter((row) => {
    if (from && row.event.occurredAt < from) return false;
    if (to && row.event.occurredAt > to) return false;
    if (type && row.event.type !== type) return false;
    if (severity && row.event.severity < Number(severity)) return false;
    if (unit && row.event.vehicleId !== unit) return false;
    if (many && !many.includes(row.event.vehicleId ?? '')) return false;
    if (review && row.event.reviewStatus !== review) return false;
    if (assignee === 'none' ? row.event.assigneeId : assignee && row.event.assigneeId !== assignee)
      return false;
    if (
      q &&
      !`${row.event.type.replaceAll('_', ' ')} ${row.vehicleName} ${row.vehiclePlate} ${row.event.address}`
        .toLowerCase()
        .includes(q)
    )
      return false;
    return true;
  });
}

export { sensorsFor } from './sensors';

/** The chart's ~600 points, or with `every` each message a device sending every 30 s would have. */
export function seriesFor(u: Unit, from: string, to: string, every = false) {
  const begin = Date.parse(from);
  const end = Date.parse(to);
  const seed = Number(u.id.slice(1));
  const points: SensorSeries['points'] = [];
  if (!Number.isFinite(begin) || !Number.isFinite(end) || end <= begin)
    return { sensors: SERIES_SENSORS, points };
  const step = every ? 30_000 : Math.max(5000, Math.ceil((end - begin) / 600));
  let odometer = u.odometerKm - 60;
  // Metres driven since the window began, so the position keeps pace with the speed beside it.
  let driven = 0;
  const round = roundOf(u.id);
  for (let t = begin; t <= Math.min(end, Date.now()); t += step) {
    const day = new Date(t).toISOString().slice(0, 10);
    const trip = tripsFor(u, day).find((x) => t >= Date.parse(x.begin) && t <= Date.parse(x.end));
    const k = t / MIN;
    // A window of minutes is an event's: the unit is driving, and the numbers move by the second.
    // A trip's window is longer and reads its speed off the trip, as a whole day does.
    const short = end - begin < 15 * MIN;
    const speed = short
      ? Math.max(0, Math.round(42 + 22 * Math.sin(t / 17_000 + seed)))
      : trip
        ? Math.max(0, Math.round(trip.avgSpeedKmh + 14 * Math.sin(k / 3 + seed)))
        : 0;
    odometer += (speed * step) / HOUR;
    driven += (speed / 3.6) * (step / 1000);
    const [latitude, longitude] = round
      ? spotOn(round, driven).at
      : [u.position.latitude, u.position.longitude];
    // Now and then a message without a fix, as messagesFor sends it, and a stretch the modem
    // reports no signal level, so the charts show a gap where a value is missing.
    const noFix = points.length % 37 === 5;
    const quiet = Math.sin(k / 45 + seed) > 0.96;
    points.push({
      at: new Date(t).toISOString(),
      position: noFix ? null : { latitude, longitude },
      values: {
        speed,
        ignition: trip || short ? 1 : 0,
        satellites: 9 + Math.round(2 * Math.sin(k / 50 + seed)),
        ...(quiet
          ? {}
          : { signal: 22 + Math.round(5 * Math.sin((short ? t / 23_000 : k / 31) + seed)) }),
        altitude: 35 + Math.round(18 * Math.sin((short ? t / 60_000 : k / 40) + seed)),
        heading: trip ? Math.round((k * 7 + seed * 40) % 360) : 0,
        odometer: Math.round(odometer * 10) / 10,
      },
      // What a JT/T 808 camera adds to a position: extra items and its ADAS/DSM flags.
      params: {
        'external.powersource.voltage':
          Math.round((trip ? 27.8 : 24.6) * 10 + Math.sin(k / 9)) / 10,
        'fuel.volume': Math.round(180 - (odometer % 400) / 3),
        'engine.ignition.status': Boolean(trip || short),
        'door.lock.status': Boolean(trip) || Math.sin(k / 13 + seed) <= 0.8,
        'gnss.constellation.enum': 'BeiDou+GPS',
      },
      alarms: trip && Math.sin(k / 17 + seed) > 0.97 ? ['adas_lane_departure'] : [],
    });
  }
  // A month at 30 s is under the server's cap, so the demo never cuts.
  return { sensors: SERIES_SENSORS, points, ...(every ? { truncated: false } : {}) };
}

/** The day's messages as the server lists them: newest first, a few without a fix, late ones stored. */
const seedOf = (u: Unit) => Number(u.id.slice(1));

export function messagesFor(u: Unit, from: string, to: string) {
  // One message asked by its own time: the day around it, then just that one.
  const one = from === to ? from : null;
  const day = one ? new Date(one).toISOString().slice(0, 10) : '';
  const { points } = one
    ? seriesFor(u, `${day}T00:00:00.000Z`, `${day}T23:59:59.999Z`)
    : seriesFor(u, from, to);
  // On the day's line, so a message's dot lands on the track drawn beside it.
  const line = trackFor(u, one ? `${day}T00:00:00.000Z` : from, one ? `${day}T23:59:59.999Z` : to);
  const near = (t: number) => {
    let best = line[0];
    for (const p of line)
      if (Math.abs(Date.parse(p.at) - t) < Math.abs(Date.parse(best?.at ?? '') - t)) best = p;
    return best;
  };
  const messages = points
    .map((p, i) => {
      const noFix = i % 37 === 5;
      const stored = i % 53 === 11;
      return {
        timestamp: p.at,
        receivedAt: new Date(
          Date.parse(p.at) + (stored ? 47 * MIN : 800 + (i % 7) * 150),
        ).toISOString(),
        kind: stored ? 'stored' : 'live',
        position: {
          latitude: noFix ? 0 : ((near(Date.parse(p.at)) ?? p).position?.latitude ?? 0),
          longitude: noFix ? 0 : ((near(Date.parse(p.at)) ?? p).position?.longitude ?? 0),
          altitude: p.values.altitude ?? 0,
          speed: noFix ? 0 : (p.values.speed ?? 0),
          direction: p.values.heading ?? 0,
          satellites: noFix ? 0 : (p.values.satellites ?? 0),
        },
        alarms: p.alarms,
        params: {
          'alarm.bitmask': p.alarms.length ? 0x4000 : 0,
          'status.bitmask': (p.values.ignition ? 1 : 0) | (noFix ? 0 : 2),
          'position.valid': !noFix,
          'engine.ignition.status': Boolean(p.values.ignition),
          'vehicle.mileage': p.values.odometer ?? 0,
          'gsm.signal.level': p.values.signal ?? 0,
          ...(noFix ? {} : { 'fuel.volume': p.params['fuel.volume'] ?? 0 }),
          ...(i % 5 === 0 ? { 'jt808.0xe1': '0000', 'jt808.0xeb_0x00b2': '896d' } : {}),
        },
      };
    })
    .reverse()
    .filter((m) => !one || m.timestamp === one)
    .map((m, i) =>
      one ? { ...m, address: m.params['position.valid'] ? pick(STREETS, i + seedOf(u)) : null } : m,
    );
  return { messages, more: false };
}

/** What somebody said a trip was for, by unit and start: the fixtures are rebuilt on every call. */
export const tripPurposes = new Map<string, Trip['purpose']>();

/** When each day's first trip begins; it is the one that starts with a note. */
const FIRST_TRIP = 'T06:30:00.000Z';
const tripThreads = new Map<string, Comment[]>();

/** A trip's thread by unit and start, oldest first, kept in memory once asked for. */
export function tripThreadOf(unitId: string, begin: string): Comment[] {
  const key = `${unitId}|${begin}`;
  let thread = tripThreads.get(key);
  if (!thread) {
    const by = users[1] ?? users[0];
    thread = begin.endsWith(FIRST_TRIP)
      ? [
          {
            id: `${key}|n0`,
            eventId: null,
            authorId: by?.id ?? '',
            authorName: by?.name ?? '',
            kind: 'comment',
            body: 'Delivery to the depot',
            at: new Date(Date.parse(begin) + 50 * MIN).toISOString(),
          },
        ]
      : [];
    tripThreads.set(key, thread);
  }
  return thread;
}

/** The unit's trips that day; on today only those already over, as a real install would know them. */
export function tripsFor(u: Unit, day: string): Trip[] {
  const now = Date.now();
  return tripsOf(u, day)
    .filter((t) => Date.parse(t.end) <= now)
    .map((t) => {
      const key = `${u.id}|${t.begin}`;
      const notes = tripThreadOf(u.id, t.begin).filter((line) => line.kind === 'comment');
      return {
        ...t,
        purpose: tripPurposes.has(key) ? (tripPurposes.get(key) ?? null) : t.purpose,
        note: notes.at(-1)?.body ?? null,
      };
    });
}

function tripsOf(u: Unit, day: string): Trip[] {
  const base = Date.parse(`${day}${FIRST_TRIP}`);
  const i = Number(u.id.slice(1));
  return Array.from({ length: 3 + (i % 3) }, (_, n) => {
    const startAddress = pick(STREETS, n + i);
    const endAddress = pick(STREETS, n + i + 1);
    // The length of the road between the two addresses, so the card and the line agree.
    const distanceKm = Math.round(legOf(startAddress, endAddress).length / 100) / 10;
    const avgSpeedKmh = 30 + ((n + i) % 12);
    const idleMs = (4 + n) * MIN;
    const begin = base + n * 3 * HOUR;
    return {
      id: `${u.id}-${day}-t${n}`,
      begin: new Date(begin).toISOString(),
      end: new Date(begin + Math.round((distanceKm / avgSpeedKmh) * HOUR) + idleMs).toISOString(),
      distanceKm,
      maxSpeedKmh: avgSpeedKmh + 24 + ((n + i) % 15),
      avgSpeedKmh,
      idleMs,
      startAddress,
      endAddress,
      co2Kg: Math.round(distanceKm * 180) / 1000,
      purpose: n === 1 ? 'private' : n === 0 ? 'business' : null,
      note: null,
      driver: driverAt(u.id, begin),
    };
  });
}

export function usageFor(): DataUsage[] {
  return Array.from({ length: 30 }, (_, i) => ({
    day: ymd((29 - i) * DAY),
    bytes: (14 + ((i * 7) % 19)) * 1024 * 1024,
  }));
}

export function sdClipsFor(u: Unit, from?: string | null): SdClip[] {
  const out: SdClip[] = [];
  const start = from ? Date.parse(from) : Date.parse(`${ymd(DAY)}T00:00:00Z`);
  for (let channel = 1; channel <= (u.cameraChannels ?? 0); channel += 1) {
    for (let n = 0; n < 14; n += 1) {
      const begin = 5 * HOUR + n * 70 * MIN + channel * 9 * MIN;
      out.push({
        channel,
        begin: new Date(start + begin).toISOString(),
        end: new Date(start + begin + (3 + (n % 7)) * MIN).toISOString(),
        sizeBytes: (6 + (n % 5) * 3) * 1024 * 1024,
      });
    }
  }
  return out;
}

/**
 * The day's trips drawn as positions: each one along the streets between its two addresses, one
 * point a minute, faster and slower by turns, and one at every corner of the road between them,
 * so the line turns where the street does instead of cutting across the block. Built from the very trips the list shows, so picking
 * one narrows the line instead of drawing a second, unrelated day.
 */
export function trackFor(u: Unit, from: string, to: string): TrackPoint[] {
  const begin = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(begin) || !Number.isFinite(end) || end <= begin) return [];
  // The midpoint, not the edge: a local midnight is the previous day in UTC.
  const day = new Date((begin + end) / 2).toISOString().slice(0, 10);
  const seed = Number(u.id.slice(1));
  const out: TrackPoint[] = [];
  for (const trip of tripsFor(u, day)) {
    const leg = legOf(trip.startAddress ?? '', trip.endAddress ?? '');
    const start = Date.parse(trip.begin);
    const minutes = Math.floor((Date.parse(trip.end) - start) / MIN);
    // How hard the unit drives each minute; scaled so the minutes add up to the whole road.
    const pace = Array.from({ length: minutes }, (_, k) =>
      Math.max(0.1, 1 + 0.45 * Math.sin(k / 3 + seed)),
    );
    const perPace = leg.length / pace.reduce((sum, p) => sum + p, 0);
    let metres = 0;
    const put = (t: number, [lat, lon]: [number, number], speed: number) => {
      if (t >= begin && t <= end)
        out.push({
          at: new Date(t).toISOString(),
          position: { latitude: lat, longitude: lon, speed },
        });
    };
    for (let k = 0; k <= minutes; k += 1) {
      const step = k === 0 ? 0 : (pace[k - 1] ?? 0) * perPace;
      const speed = Math.round((step / 1000) * 60);
      const t = start + k * MIN;
      // Each corner passed this minute, at the moment the even pace of the minute reaches it.
      for (const [corner, at] of step > 0 ? cornersBetween(leg, metres, metres + step) : [])
        put(Math.round(t - MIN + ((at - metres) / step) * MIN), corner, speed);
      metres += step;
      put(t, pointOn(leg, metres), speed);
    }
  }
  return out;
}

/** The `units` and `groups` a call narrows by, comma-separated or repeated; null for every unit. */
export function unitsOf(query: URLSearchParams): string[] | null {
  const list = (key: string) =>
    query
      .getAll(key)
      .flatMap((v) => v.split(','))
      .filter(Boolean);
  return scopeIds(list('units'), list('groups'));
}
