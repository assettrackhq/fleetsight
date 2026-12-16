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
import { driveDay } from './drive.js';
import { assignDrivers } from './drivers.js';
import { makeFleet, rng } from './fleet.js';

/// Enough to fill a dashboard and still finish while somebody watches: twelve units over a
/// fortnight is about thirty thousand reports, which intake takes in well under a minute.
export const DEMO_UNITS = 12;
export const DEMO_DAYS = 14;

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
  const random = rng(asked.seed ?? 20_261_206);

  const fleet = await makeFleet(units, random);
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
      const day = driveDay(unit, midnight, random);
      unit.odometerKm = day.odometerKm;
      if (day.positions.length === 0 && day.health.length === 0) continue;
      const applied = await ingestBatch({
        gateway: 'demo',
        sentAt: new Date(Math.min(now, midnight + DAY_MS - 1)).toISOString(),
        positions: day.positions.filter((p) => past(p.timestamp)),
        events: day.events.filter((e) => past(e.occurredAt)),
        media: day.media.filter((m) => past(m.startedAt)),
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
  await assignDrivers(since, vehicleIds);
  const count = async (type: string): Promise<number> =>
    (await db.select(columns(interval)).from(interval).where(eq(interval.type, type))).length;
  filled.trips = await count('trip');
  filled.parkings = await count('parking');
  return filled;
}
