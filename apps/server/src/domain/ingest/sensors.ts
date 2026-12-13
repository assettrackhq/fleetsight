// What a unit's sensors read now: each shown sensor of the unit at its last valid value, with the
// time of the message that gave it.
import type { Sensor, SensorDef } from '@fleetsight-core/contract';
import { asc, eq, inArray } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { vehicle } from '../../db/schema.js';
import { compileSet, midHistory, readingOf, sensorsOf } from '../sensors/index.js';
import {
  answered,
  carriedBy,
  evaluatePages,
  needs,
  type PageReader,
  readPage,
  type Walk,
  walkBack,
} from './lookBack.js';
import { replayForward } from './replay.js';

/** Telemetry is keyed by ident, not vehicle id, so every read here starts from the vehicle row. */
export async function identOf(id: string): Promise<string | null> {
  return (
    (await db.select({ ident: vehicle.ident }).from(vehicle).where(eq(vehicle.id, id)))[0]?.ident ??
    null
  );
}

/** `null` when the unit does not exist; no valid fix yet is an empty list. */
export async function latestReadings(id: string): Promise<Sensor[] | null> {
  const units = await db
    .select({ id: vehicle.id, ident: vehicle.ident })
    .from(vehicle)
    .where(eq(vehicle.id, id));
  if (units.length === 0) return null;
  return (await readingsOf(units)).get(id) ?? [];
}

/**
 * The latest readings of many units, in the fleet's order (by name); an id that is no unit is left
 * out. No ids means every unit, up to the cap.
 */
export async function fleetReadings(
  ids: string[] | undefined,
): Promise<{ unitId: string; sensors: Sensor[] }[]> {
  const units = await db
    .select({ id: vehicle.id, ident: vehicle.ident })
    .from(vehicle)
    .where(ids ? inArray(vehicle.id, ids) : undefined)
    .orderBy(asc(vehicle.name), asc(vehicle.id))
    .limit(limits.sensors.units);
  const read = await readingsOf(units);
  return units.map((u) => ({ unitId: u.id, sensors: read.get(u.id) ?? [] }));
}

/**
 * Each unit's shown sensors, keyed by unit id. When every sensor resolves in the newest page this
 * is two statements after the caller's one for the units: the page and the sensors; the parameters
 * beyond the columns come third only when a formula reads one. What is still open after it either
 * was never carried by the unit and reads N/A at once, or walks back (`lookBack.ts`); a sensor
 * whose newest value reads back past its page through `prev()` is replayed from the first message.
 */
export async function readingsOf(
  units: { id: string; ident: string }[],
  read: PageReader = readPage,
): Promise<Map<string, Sensor[]>> {
  const out = new Map<string, Sensor[]>();
  if (units.length === 0) return out;
  const size = limits.sensors.latestPage;
  const first = await read(
    units.map((u) => ({ ident: u.ident, before: null })),
    size,
  );
  const defs = await sensorsOf(units.map((u) => u.id));

  const walks: { id: string; shown: SensorDef[]; walk: Walk }[] = [];
  for (const u of units) {
    const all = defs.get(u.id) ?? [];
    const shown = all.filter((d) => d.shown);
    const set = compileSet(all);
    if (!first.get(u.ident)?.length) out.set(u.id, []);
    // A stored set that does not compile cannot come through the API; every sensor reads N/A.
    else if ('error' in set)
      out.set(
        u.id,
        shown.map((d) => readingOf(d, null, null)),
      );
    else {
      const walk = {
        ident: u.ident,
        set,
        open: shown,
        blocked: [],
        found: new Map(),
        needs: new Set<string>(),
        from: null,
        seed: midHistory(),
        fromFirst: false,
        before: null,
        done: false,
      };
      walks.push({ id: u.id, shown, walk });
    }
  }
  await evaluatePages(
    walks.map((w) => w.walk),
    first,
    size,
  );

  const open = walks.map((w) => w.walk).filter((w) => !w.done);
  if (open.length > 0) {
    const wanted = open.flatMap((w) => w.open.flatMap((d) => needs(w.set, d)));
    const carried = await carriedBy(
      open.map((w) => w.ident),
      wanted,
    );
    for (const w of open) {
      const has = carried.get(w.ident) ?? (() => false);
      // A sensor with no parameter at all (a constant) is never skipped.
      w.open = w.open.filter((d) => {
        const p = needs(w.set, d);
        return p.length === 0 || p.some(has);
      });
      w.done = answered(w);
    }
    await walkBack(open, read);
  }
  await replayForward(walks.map((w) => w.walk));

  for (const { id, shown, walk } of walks)
    out.set(
      id,
      shown.map((d) => walk.found.get(d.id) ?? readingOf(d, null, null)),
    );
  return out;
}
