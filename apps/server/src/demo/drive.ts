// One unit's day: where it drove, what the camera shouted about, and how the camera itself was. The
// shapes are the gateway's own, so a stand is filled through the same intake a real camera is read
// by — there is no second way into this database and a demo must not become one.

import type {
  IngestEvent,
  IngestHealth,
  IngestMedia,
  IngestPosition,
  IngestUsage,
} from '@fleetsight-core/contract';
import type { Fault, Unit } from './fleet.js';

/// A report every half minute while the engine runs, which is what the cameras send.
const EVERY_MS = 30_000;

const MINUTE = 60_000;

/// What a camera shouts about, how often, and how bad it is when it does. Weights are the shape of a
/// real month: hard braking all day, a rollover almost never.
const KINDS: { type: string; weight: number; severity: [number, number] }[] = [
  { type: 'harsh_braking', weight: 30, severity: [2, 5] },
  { type: 'harsh_acceleration', weight: 14, severity: [2, 4] },
  { type: 'harsh_cornering', weight: 11, severity: [2, 5] },
  { type: 'speeding', weight: 15, severity: [3, 7] },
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

/// Where a unit is after driving `through` of its ring, with a little wander so two days over the
/// same ring are not the same line on the map.
function along(unit: Unit, through: number, random: () => number): [number, number] {
  const ring = unit.depot.ring;
  const span = through * ring.length;
  const leg = Math.floor(span) % ring.length;
  const into = span - Math.floor(span);
  const from = ring[leg]!;
  const to = ring[(leg + 1) % ring.length]!;
  const wander = 0.0012;
  return [
    from[0] + (to[0] - from[0]) * into + (random() - 0.5) * wander,
    from[1] + (to[1] - from[1]) * into + (random() - 0.5) * wander,
  ];
}

const bearing = (from: [number, number], to: [number, number]): number => {
  const deg = (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
  return Math.round((deg + 360) % 360);
};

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
      at: new Date(midnight + 8 * 60 * MINUTE).toISOString(),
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
  let clock = midnight + (6 * 60 + between(random, 0, 90)) * MINUTE;
  for (let trip = 0; trip < trips; trip += 1) {
    const minutes = between(random, 22, 74);
    /// A city round, so the ring is covered in proportion to how long the unit was out.
    const laps = minutes / 95;
    const start = clock;
    let last = along(unit, 0, random);

    for (let ms = 0; ms <= minutes * MINUTE; ms += EVERY_MS) {
      const through = (ms / (minutes * MINUTE)) * laps;
      const at = along(unit, through, random);
      /// A stop at a light or a delivery: a flat 50 km/h all day makes every speed chart a line.
      const stopped = random() < 0.12;
      const speedKmh = stopped ? 0 : between(random, 18, 68);
      odometerKm += speedKmh * (EVERY_MS / 3_600_000);
      const when = new Date(start + ms).toISOString();
      positions.push({
        ident: unit.ident,
        occurredAt: when,
        receivedAt: when,
        valid: random() > 0.01,
        lat: at[0],
        lon: at[1],
        speedKmh,
        headingDeg: bearing(last, at),
        altitudeM: between(random, 60, 240),
        odometerKm: Math.round(odometerKm * 10) / 10,
        satellites: between(random, 7, 14),
        rssi: between(random, 14, 31),
        acc: true,
        kind: 'live',
      });
      last = at;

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
          lat: at[0],
          lon: at[1],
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
    const parkedAt = start + minutes * MINUTE;
    for (let n = 1; n <= between(random, 2, 4); n += 1) {
      const when = new Date(parkedAt + n * 5 * MINUTE).toISOString();
      positions.push({
        ident: unit.ident,
        occurredAt: when,
        receivedAt: when,
        valid: true,
        lat: last[0],
        lon: last[1],
        speedKmh: 0,
        headingDeg: 0,
        altitudeM: between(random, 60, 240),
        odometerKm: Math.round(odometerKm * 10) / 10,
        satellites: between(random, 7, 14),
        rssi: between(random, 14, 31),
        acc: false,
        kind: 'live',
      });
    }
    clock = parkedAt + between(random, 40, 200) * MINUTE;
  }

  return {
    positions,
    events,
    media,
    health: [
      {
        ident: unit.ident,
        at: new Date(midnight + 8 * 60 * MINUTE).toISOString(),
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

/// The file an alarm brings in, left `pending`: a demo stand has no video behind it, and a row that
/// claims to be ready is a player that fails rather than one that says it is waiting.
function clipFor(unit: Unit, alarmNo: string, when: string, random: () => number): IngestMedia {
  const seconds = between(random, 12, 30);
  return {
    key: `${alarmNo}-clip`,
    ident: unit.ident,
    alarmNo,
    kind: 'event_clip',
    channel: between(random, 1, unit.channels),
    startedAt: when,
    durationMs: seconds * 1000,
    sizeBytes: seconds * 240_000,
    status: 'pending',
    storageKey: `demo/${unit.ident}/${alarmNo}.mp4`,
    contentType: 'video/mp4',
    fileName: `01_0${between(random, 1, unit.channels)}_DEMO_1_${alarmNo}.mp4`,
  };
}
