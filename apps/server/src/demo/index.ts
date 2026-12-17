// Fills a demo stand: a fleet, a fortnight of driving behind it, and the sweeps run so the screens
// that read trips and silences have something to read. Everything goes in through `ingestBatch`,
// the one way telemetry enters this database.

import { eq } from 'drizzle-orm';
import { DAY_MS } from '../config/time.js';
import { columns, db } from '../db/client.js';
import { interval } from '../db/schema.js';
import { ingestBatch } from '../domain/ingest/index.js';
import { runSweeps } from '../jobs/intervals.js';
import { answerWithAlerts } from './alerts.js';
import { writeClips } from './clips.js';
import { driveDay } from './drive.js';
import { assignDrivers } from './drivers.js';
import { makeFleet, rng } from './fleet.js';
import { reviewBoard } from './review.js';
import { nameStand } from './settings.js';
import { keepShowcase } from './showcase.js';
import { makeTachographs } from './tacho.js';
import { makeTeam } from './team.js';
import { makeDepots } from './zones.js';

/// Enough to fill a dashboard and still finish while somebody watches: twelve units over a
/// fortnight is about thirty thousand reports, which intake takes in well under a minute.
export const DEMO_UNITS = 12;
export const DEMO_DAYS = 14;
export const DEMO_SEED = 20_261_206;

/**
 * The draw behind one unit's day, from the seed, the unit and the day alone. A day drawn this way
 * is the same day whoever draws it, so the live loop carries on the morning the fill wrote rather
 * than starting another one halfway through a trip.
 */
export function dayRandom(seed: number, ident: string, midnight: number): () => number {
  const n = Number(ident.replace(/\D/g, ''));
  return rng((seed + n * 7_919 + Math.floor(midnight / DAY_MS) * 104_729) >>> 0);
}

export interface Filled {
  units: number;
  days: number;
  positions: number;
  events: number;
  media: number;
  trips: number;
  parkings: number;
}

/**
 * A stand, built day by day in order. The order matters: intake keeps the last position it is given
 * as where a unit is now, so a day delivered out of turn would leave the fleet parked in the past.
 */
export async function fillDemo(
  asked: {
    units?: number;
    days?: number;
    seed?: number;
    onDay?: (day: number, of: number) => void;
  } = {},
): Promise<Filled> {
  const units = asked.units ?? DEMO_UNITS;
  const days = asked.days ?? DEMO_DAYS;
  const seed = asked.seed ?? DEMO_SEED;
  const fleet = await makeFleet(units, rng(seed));
  /// Before the first day, so intake records the visits as it goes rather than a replay later.
  await makeDepots();
  const filled: Filled = {
    units: fleet.length,
    days,
    positions: 0,
    events: 0,
    media: 0,
    trips: 0,
    parkings: 0,
  };

  /// Midnight UTC of the first day. The last day is today, so the console opens on a fleet that was
  /// driving this morning rather than one that stopped a fortnight ago.
  /// Today is cut at this moment: a stand filled at noon has no drive, alarm or clip from the
  /// afternoon, which the console would show as having already happened.
  const now = Date.now();
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const past = (iso: string): boolean => Date.parse(iso) <= now;
  for (let back = days - 1; back >= 0; back -= 1) {
    const midnight = today - back * DAY_MS;
    for (const unit of fleet) {
      const day = driveDay(unit, midnight, dayRandom(seed, unit.ident, midnight));
      unit.odometerKm = day.odometerKm;
      if (day.positions.length === 0 && day.health.length === 0) continue;
      const applied = await ingestBatch({
        gateway: 'demo',
        sentAt: new Date(Math.min(now, midnight + DAY_MS - 1)).toISOString(),
        positions: day.positions.filter((p) => past(p.timestamp)),
        events: day.events.filter((e) => past(e.occurredAt)),
        media: await writeClips(day.media.filter((m) => past(m.startedAt))),
        health: day.health.filter((h) => past(h.at)),
        usage: day.usage,
      });
      filled.positions += applied.positions;
      filled.events += applied.events;
      filled.media += applied.media;
    }
    asked.onDay?.(days - back, days);
  }

  /// Intake writes a trip as its reports arrive; the sweep is what closes the one still open at the
  /// end, and the silences. Counted off the table rather than taken from the sweep's own number,
  /// which is only what that last pass closed.
  await runSweeps();
  const since = new Date(today - (days - 1) * DAY_MS);
  const vehicleIds = fleet.map((unit) => unit.id);
  await answerWithAlerts(since, vehicleIds);
  const drivers = await assignDrivers(since, vehicleIds);
  await makeTachographs(vehicleIds, drivers, now);
  const team = await makeTeam();
  await reviewBoard(team, vehicleIds, now);
  await keepShowcase(team[0]!, vehicleIds);
  await nameStand();
  const count = async (type: string): Promise<number> =>
    (await db.select(columns(interval)).from(interval).where(eq(interval.type, type))).length;
  filled.trips = await count('trip');
  filled.parkings = await count('parking');
  return filled;
}
