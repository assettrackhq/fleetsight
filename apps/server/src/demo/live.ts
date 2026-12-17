// Keeps a filled demo stand driving: every tick hands intake whatever each unit's day has reached
// since the last one, so the map moves, trips close and cards arrive the way a real fleet's do.

import { desc, eq, like } from 'drizzle-orm';
import { DAY_MS } from '../config/time.js';
import { db } from '../db/client.js';
import { currentOrg } from '../db/org.js';
import { telemetry, vehicle } from '../db/schema.js';
import { ingestBatch } from '../domain/ingest/index.js';
import type { Job } from '../ports/index.js';
import { writeClips } from './clips.js';
import { type Day, driveDay, EVERY_MS } from './drive.js';
import { makeFleet, rng, type Unit } from './fleet.js';
import { DEMO_SEED, dayRandom } from './index.js';

/**
 * The job the server runs under `FS_DEMO_LIVE=yes`. It drives the stand the default seed built,
 * which is what `fleetsight demo` without `--seed` writes. A gap while the server was down stays a
 * gap, as it would for a camera out of coverage.
 */
export function liveJob(seed = DEMO_SEED): Job {
  const started = Date.now();
  /// The last tick per organisation: the job runs once for each organisation `eachOrg` walks, and
  /// one shared mark would leave every organisation after the first with nothing new to send.
  const ticked = new Map<string, number>();
  /// Where each unit's odometer stood when its day began, keyed by unit and day. A day is drawn
  /// from zero, so a restart mid-day reads the odometer back rather than jumping it.
  const bases = new Map<string, number>();

  return {
    name: 'demo-live',
    every: EVERY_MS,
    run: async () => {
      const now = Date.now();
      const org = currentOrg();
      const since = ticked.get(org) ?? started;
      const fleet = await demoFleet(seed);
      for (const unit of fleet) {
        for (let midnight = floorDay(since); midnight <= now; midnight += DAY_MS) {
          const day = driveDay(
            { ...unit, odometerKm: 0 },
            midnight,
            dayRandom(seed, unit.ident, midnight),
          );
          const key = `${unit.id}:${midnight}`;
          const base = bases.get(key) ?? (await baseOf(unit.ident, day, since));
          bases.set(key, base);
          await send(day, base, since, now);
        }
      }
      for (const key of bases.keys()) {
        if (Number(key.split(':')[1]) < floorDay(now) - DAY_MS) bases.delete(key);
      }
      ticked.set(org, now);
    },
  };
}

const floorDay = (at: number): number => Math.floor(at / DAY_MS) * DAY_MS;

/// The fleet as the fill drew it. The roster is the first thing drawn from the seed, so the same
/// count gives back the same units with the same faults.
async function demoFleet(seed: number): Promise<Unit[]> {
  const count = (
    await db.select({ id: vehicle.id }).from(vehicle).where(like(vehicle.ident, 'demo-%'))
  ).length;
  return count === 0 ? [] : makeFleet(count, rng(seed));
}

async function baseOf(ident: string, day: Day, since: number): Promise<number> {
  const last = await db
    .select({ km: telemetry.odometerKm })
    .from(telemetry)
    .where(eq(telemetry.ident, ident))
    .orderBy(desc(telemetry.at))
    .limit(1);
  const reached = day.positions.filter((p) => Date.parse(p.timestamp) <= since).at(-1);
  return (last[0]?.km ?? 0) - Number(reached?.params?.['vehicle.mileage'] ?? 0);
}

async function send(day: Day, base: number, since: number, now: number): Promise<void> {
  const due = (iso: string): boolean => {
    const at = Date.parse(iso);
    return at > since && at <= now;
  };
  const positions = day.positions.filter((p) => due(p.timestamp));
  const events = day.events.filter((e) => due(e.occurredAt));
  const media = day.media.filter((m) => due(m.startedAt));
  const health = day.health.filter((h) => due(h.at));
  if (positions.length + events.length + media.length + health.length === 0) return;
  await ingestBatch({
    gateway: 'demo',
    sentAt: new Date(now).toISOString(),
    positions: positions.map((p) => ({
      ...p,
      params: {
        ...p.params,
        'vehicle.mileage':
          Math.round((base + Number(p.params?.['vehicle.mileage'] ?? 0)) * 10) / 10,
      },
    })),
    events,
    media: await writeClips(media),
    health,
    usage: day.usage,
  });
}
