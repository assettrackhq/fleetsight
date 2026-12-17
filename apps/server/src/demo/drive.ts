// One unit's day: where it drove, what the camera shouted about, and how the camera itself was. The
// shapes are the gateway's own, so a stand is filled through the same intake a real camera is read
// by — there is no second way into this database and a demo must not become one.

import type {
  EventType,
  IngestEvent,
  IngestHealth,
  IngestMedia,
  IngestPosition,
  IngestUsage,
} from '@fleetsight/contract';
import { METRES_PER_KM } from '@fleetsight/contract';
import { HOUR_MS, MINUTE_MS } from '../config/time.js';
import { CLIP_MS } from './clips.js';
import type { Fault, Unit } from './fleet.js';
import { roadOf } from './road.js';

/// A report every half minute while the engine runs, which is what the cameras send.
export const EVERY_MS = 30_000;

/// What a camera shouts about, how often, and how bad it is when it does. Weights are the shape of a
/// real month: hard braking all day, a rollover almost never.
const KINDS: { type: EventType; weight: number; severity: [number, number] }[] = [
  { type: 'harsh_brake', weight: 30, severity: [2, 5] },
  { type: 'harsh_accel', weight: 14, severity: [2, 4] },
  { type: 'harsh_corner', weight: 11, severity: [2, 5] },
  { type: 'overspeed', weight: 15, severity: [3, 7] },
  { type: 'distraction', weight: 9, severity: [3, 6] },
  { type: 'phone_use', weight: 7, severity: [4, 8] },
  { type: 'no_seatbelt', weight: 6, severity: [3, 6] },
  { type: 'fatigue', weight: 4, severity: [5, 9] },
  { type: 'forward_collision', weight: 3, severity: [6, 9] },
  { type: 'lens_blocked', weight: 1, severity: [4, 7] },
];

const TOTAL_WEIGHT = KINDS.reduce((sum, k) => sum + k.weight, 0);

/// Alarms this severe arrive with a clip. A camera that uploaded a file for every hard brake would
/// never finish, which is why an install sees most of its cards with nothing attached.
const CLIP_FROM = 5;

const pick = (random: () => number): (typeof KINDS)[number] => {
  let n = random() * TOTAL_WEIGHT;
  for (const kind of KINDS) {
    n -= kind.weight;
    if (n <= 0) return kind;
  }
  return KINDS[0]!;
};

const between = (random: () => number, low: number, high: number): number =>
  low + Math.floor(random() * (high - low + 1));

/// The demo units are JT/T 808 cameras: mileage, item 0x01, is in tenths of a km as sent.
export const MILEAGE = 'jt808.0x01';

/// A report's items as a JT/T 808 camera sends them: status word with ACC (bit 0) and positioned
/// (bit 1), mileage and signal level.
const asSent = (acc: boolean, positioned: boolean, km: number, signal: number) => ({
  'jt808.status': (acc ? 1 : 0) | (positioned ? 2 : 0),
  [MILEAGE]: Math.round(km * 10),
  'jt808.0x30': signal,
});

export interface Day {
  positions: IngestPosition[];
  events: IngestEvent[];
  media: IngestMedia[];
  health: IngestHealth[];
  usage: IngestUsage[];
  /// What the odometer reads at the end of the day, which the next day starts from.
  odometerKm: number;
}

/// A day with no trips at all: a weekend, a unit in the yard, or one whose camera is off the air.
const parked = (unit: Unit, midnight: number, fault: Fault): Day => ({
  positions: [],
  events: [],
  media: [],
  health: [
    {
      ident: unit.ident,
      at: new Date(midnight + 8 * 60 * MINUTE_MS).toISOString(),
      online: fault !== 'offline',
      sd: sdOf(fault),
      obstructed: fault === 'obstructed',
      lostChannels: fault === 'channel_lost' ? [2] : [],
    },
  ],
  usage: [],
  odometerKm: unit.odometerKm,
});

const sdOf = (fault: Fault): string =>
  fault === 'sd_failing' ? 'failing' : fault === 'offline' ? 'unknown' : 'ok';

/**
 * One unit, one day. Returns the batch pieces rather than writing anything: the caller hands them to
 * `ingestBatch`, so a stand is built the way a gateway builds one.
 */
export function driveDay(unit: Unit, midnight: number, random: () => number): Day {
  /// A Saturday run happens; a Sunday one almost never. The weekday shape is what makes a
  /// utilisation chart worth looking at.
  const weekday = new Date(midnight).getUTCDay();
  const works = weekday === 0 ? random() < 0.08 : weekday === 6 ? random() < 0.4 : random() < 0.94;
  if (!works || unit.fault === 'offline') return parked(unit, midnight, unit.fault);

  const positions: IngestPosition[] = [];
  const events: IngestEvent[] = [];
  const media: IngestMedia[] = [];
  let odometerKm = unit.odometerKm;
  let alarms = 0;

  const trips = between(random, 1, 3);
  const road = roadOf(unit.depot.city);
  /// How far along the round the unit is. The day starts in the yard and each trip goes on from
  /// where the last one parked, so the map shows one unit's day rather than teleports.
  let metres = 0;
  let here = road.at(metres);
  let clock = midnight + (6 * 60 + between(random, 0, 90)) * MINUTE_MS;
  for (let trip = 0; trip < trips; trip += 1) {
    const minutes = between(random, 22, 74);
    const start = clock;

    for (let ms = 0; ms <= minutes * MINUTE_MS; ms += EVERY_MS) {
      /// A stop at a light or a delivery: a flat 50 km/h all day makes every speed chart a line.
      const stopped = random() < 0.12;
      const speedKmh = stopped ? 0 : between(random, 18, 68);
      odometerKm += speedKmh * (EVERY_MS / HOUR_MS);
      metres += (speedKmh * METRES_PER_KM * EVERY_MS) / HOUR_MS;
      here = road.at(metres);
      const when = new Date(start + ms).toISOString();
      const valid = random() > 0.01;
      positions.push({
        ident: unit.ident,
        timestamp: when,
        receivedAt: when,
        'position.latitude': here.lat,
        'position.longitude': here.lon,
        'position.speed': speedKmh,
        'position.direction': here.headingDeg,
        'position.altitude': between(random, 60, 240),
        'position.satellites': between(random, 7, 14),
        kind: 'live',
        params: {
          'position.valid': valid,
          ...asSent(true, valid, odometerKm, between(random, 14, 31)),
        },
      });

      /// About one alarm every twenty minutes of driving, which is a fleet with a driver problem
      /// worth a screen rather than a quiet one nobody would buy a console for.
      if (!stopped && random() < 0.025) {
        const kind = pick(random);
        const severity = between(random, kind.severity[0], kind.severity[1]);
        alarms += 1;
        const alarmNo = `${unit.ident}-${midnight}-${alarms}`;
        events.push({
          key: alarmNo,
          ident: unit.ident,
          type: kind.type,
          severity,
          occurredAt: when,
          receivedAt: when,
          confidence: Math.round((0.6 + random() * 0.39) * 100) / 100,
          lat: here.lat,
          lon: here.lon,
          speedKmh,
          channel: between(random, 1, unit.channels),
          alarmNo,
          source: 'camera',
          detail: { demo: true },
        });
        if (severity >= CLIP_FROM) media.push(clipFor(unit, alarmNo, when, random));
      }
    }
    /// The key out, reported a few times while the unit stands. Without these the day is one long
    /// drive to the engine: a gap in the reports is a unit out of coverage, not a unit parked, and
    /// the trip would not close until the next morning.
    const parkedAt = start + minutes * MINUTE_MS;
    for (let n = 1; n <= between(random, 2, 4); n += 1) {
      const when = new Date(parkedAt + n * 5 * MINUTE_MS).toISOString();
      positions.push({
        ident: unit.ident,
        timestamp: when,
        receivedAt: when,
        'position.latitude': here.lat,
        'position.longitude': here.lon,
        'position.speed': 0,
        'position.direction': here.headingDeg,
        'position.altitude': between(random, 60, 240),
        'position.satellites': between(random, 7, 14),
        kind: 'live',
        params: {
          'position.valid': true,
          ...asSent(false, true, odometerKm, between(random, 14, 31)),
        },
      });
    }
    clock = parkedAt + between(random, 40, 200) * MINUTE_MS;
  }

  return {
    positions,
    events,
    media,
    health: [
      {
        ident: unit.ident,
        at: new Date(midnight + 8 * 60 * MINUTE_MS).toISOString(),
        online: true,
        sd: sdOf(unit.fault),
        obstructed: unit.fault === 'obstructed',
        lostChannels: unit.fault === 'channel_lost' ? [2] : [],
      },
    ],
    /// What the day's reports and clips cost on the SIM. The gateway sends a running total for the
    /// day, not a delta, and this is read as one.
    usage: [
      {
        ident: unit.ident,
        day: new Date(midnight).toISOString().slice(0, 10),
        bytes: positions.length * 420 + media.length * 2_600_000 + between(random, 0, 900_000),
      },
    ],
    odometerKm,
  };
}

/// The file an alarm brings in. Its size is the placeholder's, which `writeClips` puts in the store
/// under this key before the batch goes to intake.
function clipFor(unit: Unit, alarmNo: string, when: string, random: () => number): IngestMedia {
  const channel = between(random, 1, unit.channels);
  return {
    key: `${alarmNo}-clip`,
    ident: unit.ident,
    alarmNo,
    kind: 'event_clip',
    channel,
    startedAt: when,
    durationMs: CLIP_MS,
    sizeBytes: 0,
    status: 'ready',
    storageKey: `demo/${unit.ident}/${alarmNo}.mp4`,
    contentType: 'video/mp4',
    fileName: `01_0${channel}_DEMO_1_${alarmNo}.mp4`,
  };
}
