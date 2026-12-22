// The morning digest: what the fleet is doing, which units need looking at, how many cards are in
// which state and how much driving the window held. The tool only words it.
import { eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { event, vehicle } from '../../db/schema.js';
import { dayIn, shiftDay } from '../../reports/day.js';
import { type ReportSpec, runSpec } from '../dashboards/index.js';
import { listUnits } from '../fleet/index.js';
import { installZone } from '../settings/index.js';
import { needsAttention } from './attention.js';
import { cardFilters } from './events.js';

const tally = (state: string) =>
  sql<number>`coalesce(sum(case when ${event.reviewStatus} = ${state} then 1 else 0 end), 0)::int`;

/// How many cards the board holds in each review state, over the same filters the board applies.
async function cardTally(from: string, to: string, zone: string) {
  const row = (
    await db
      .select({
        new: tally('new'),
        in_review: tally('in_review'),
        action_needed: tally('action_needed'),
        done: tally('done'),
        total: sql<number>`count(*)::int`,
      })
      .from(event)
      .leftJoin(vehicle, eq(vehicle.id, event.vehicleId))
      .where(await cardFilters((key) => ({ from, to })[key as 'from' | 'to'], zone))
  )[0];
  return row ?? { new: 0, in_review: 0, action_needed: 0, done: 0, total: 0 };
}

const drivingOf = (from: string, to: string): ReportSpec => ({
  source: 'trips',
  window: { from, to },
  metrics: [
    {
      field: 'distanceKm',
      agg: 'sum',
      as: 'distanceKm',
      where: [{ field: 'kind', op: '=', value: 'trip' }],
    },
    {
      field: 'durationMin',
      agg: 'sum',
      as: 'drivingMin',
      where: [{ field: 'kind', op: '=', value: 'trip' }],
    },
    {
      field: 'durationMin',
      agg: 'sum',
      as: 'idleMin',
      where: [{ field: 'kind', op: '=', value: 'idle' }],
    },
  ],
});

/// The last `days` days in the install's zone, today included.
export async function fleetDigest(days: number) {
  const zone = await installZone();
  const to = dayIn(Date.now(), zone);
  const from = shiftDay(to, -(days - 1));
  const fleet = await listUnits(zone);
  const count = (status: string) => fleet.filter((unit) => unit.status === status).length;
  const driving: Record<string, string | number> =
    (await runSpec(drivingOf(from, to), zone)).rows[0] ?? {};
  return {
    window: { from, to, days },
    fleet: {
      total: fleet.length,
      moving: count('moving'),
      idle: count('idle'),
      stopped: count('stopped'),
      offline: count('offline'),
    },
    attention: needsAttention(fleet),
    cards: await cardTally(from, to, zone),
    driving,
  };
}
