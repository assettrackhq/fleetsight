// What a unit's sensors read now: each shown sensor of the unit at its last valid value, with the
// time of the message that gave it.
import type { Sensor, SensorDef, SensorPreview } from '@routly/contract';
import { asc, count, eq, inArray } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { paramKeys, vehicle } from '../../db/schema.js';
import { compileSet, draftOf, midHistory, readingOf, sensorsOf } from '../sensors/index.js';
import { usesCaptured } from './capturedInputs.js';
import { carriedBy } from './carried.js';
import {
  answered,
  evaluatePages,
  inputsFor,
  needs,
  nullBare,
  type PageReader,
  readPage,
  readsNoPrev,
  type Walk,
  walkBack,
} from './lookBack.js';
import { momentReader } from './momentPages.js';
import { replayForward } from './replay.js';
import { evaluateSpan } from './seed.js';

/** Telemetry is keyed by ident, not vehicle id, so every read here starts from the vehicle row. */
export async function identOf(id: string): Promise<string | null> {
  return (
    (await db.select({ ident: vehicle.ident }).from(vehicle).where(eq(vehicle.id, id)))[0]?.ident ??
    null
  );
}

/** Every parameter name the unit's camera has sent, sorted: the union of its key sets. */
export async function unitSource(id: string) {
  return (
    (
      await db
        .select({ ident: vehicle.ident, protocol: vehicle.protocol })
        .from(vehicle)
        .where(eq(vehicle.id, id))
    )[0] ?? null
  );
}

export async function parametersOf(id: string): Promise<string[]> {
  const ident = await identOf(id);
  if (!ident) return [];
  const sets = await db
    .select({ keys: paramKeys.keys })
    .from(paramKeys)
    .where(eq(paramKeys.ident, ident));
  return [...new Set(sets.flatMap((s) => s.keys))].sort();
}

/** `null` when the unit does not exist; no message yet is an empty list. */
export async function latestReadings(id: string): Promise<Sensor[] | null> {
  const units = await db
    .select({ id: vehicle.id, ident: vehicle.ident, protocol: vehicle.protocol })
    .from(vehicle)
    .where(eq(vehicle.id, id));
  if (units.length === 0) return null;
  return (await readingsOf(units)).get(id) ?? [];
}

/**
 * A page of the latest readings of many units, in the fleet's order (by name); an id that is no
 * unit is left out. No ids means every unit. A page holds `FS_SENSOR_UNITS`, which bounds the
 * sensors evaluated per call, and `total` says how many units there are to page through.
 */
export async function fleetReadings(
  ids: string[] | undefined,
  page = 1,
): Promise<{
  units: { unitId: string; sensors: Sensor[] }[];
  total: number;
  page: number;
  pageSize: number;
}> {
  const pageSize = limits.sensors.units;
  const where = ids ? inArray(vehicle.id, ids) : undefined;
  const units = await db
    .select({ id: vehicle.id, ident: vehicle.ident, protocol: vehicle.protocol })
    .from(vehicle)
    .where(where)
    .orderBy(asc(vehicle.name), asc(vehicle.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const total = (await db.select({ n: count() }).from(vehicle).where(where))[0]?.n ?? 0;
  const read = await readingsOf(units);
  return {
    units: units.map((u) => ({ unitId: u.id, sensors: read.get(u.id) ?? [] })),
    total,
    page,
    pageSize,
  };
}

/**
 * Each unit's shown sensors, keyed by unit id. When every sensor resolves in the newest page this
 * is two statements after the caller's one for the units: the page and the sensors; the parameters
 * beyond the columns come third only when a formula reads one. What is still open after it either
 * was never carried by the unit and reads N/A at once, or walks back (`lookBack.ts`); a sensor
 * whose newest value reads back past its page through `prev()` is replayed from the first message.
 */
export async function readingsOf(
  units: { id: string; ident: string; protocol?: string | null }[],
  reader?: PageReader,
): Promise<Map<string, Sensor[]>> {
  const telemetryRead = reader ?? readPage;
  const out = new Map<string, Sensor[]>();
  if (units.length === 0) return out;
  const size = limits.sensors.latestPage;
  let first = await telemetryRead(
    units.map((u) => ({ ident: u.ident, before: null })),
    size,
  );
  const defs = await sensorsOf(units.map((u) => u.id));

  const walks: { id: string; shown: SensorDef[]; walk: Walk }[] = [];
  for (const u of units) {
    const all = defs.get(u.id) ?? [];
    const shown = all.filter((d) => d.shown);
    const set = compileSet(all);
    if (!first.get(u.ident)?.length && (u.protocol !== 'n9m' || 'error' in set)) out.set(u.id, []);
    // A stored set that does not compile cannot come through the API; every sensor reads N/A.
    else if ('error' in set)
      out.set(
        u.id,
        shown.map((d) => readingOf(d, null, null)),
      );
    else {
      const walk = {
        ident: u.ident,
        captured: u.protocol === 'n9m' && usesCaptured(set),
        set,
        open: shown,
        blocked: [],
        found: new Map(),
        needs: new Set<string>(),
        from: null,
        seed: midHistory(),
        fromFirst: false,
        fixedOnly: false,
        before: null,
        done: false,
      };
      walks.push({ id: u.id, shown, walk });
    }
  }
  const captured = new Set(walks.filter((w) => w.walk.captured).map((w) => w.walk.ident));
  const read = momentReader(telemetryRead);
  // Definitions decide whether evidence belongs in the first page, without reading telemetry twice.
  if (captured.size > 0)
    first = await momentReader(async (asked) =>
      Promise.resolve(new Map(asked.map((u) => [u.ident, first.get(u.ident) ?? []]))),
    )(
      units.map((u) => ({ ident: u.ident, before: null, captured: captured.has(u.ident) })),
      size,
    );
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
      const c = carried.get(w.ident);
      // Only a sensor that is null without its parameters reads N/A for never having carried
      // one: a constant, or `x ?? 0`, is evaluated as a single pass would.
      w.open = w.open.filter((d) => {
        const p = needs(w.set, d);
        return p.length === 0 || p.some((k) => c?.has(k)) || !nullBare(w.set, d);
      });
      // Null on every keyed row, and reading no earlier one, so only a legacy row can give it.
      if (c?.aboveLegacy)
        w.legacy = {
          above: c.aboveLegacy,
          keyless: new Set(
            w.open
              .filter((d) => {
                const p = needs(w.set, d);
                return (
                  p.length > 0 && !p.some(c.keyed) && readsNoPrev(w.set, d) && nullBare(w.set, d)
                );
              })
              .map((d) => d.id),
          ),
        };
      w.done = answered(w);
    }
    await walkBack(open, (asked, count, fixed) =>
      read(
        asked.map((u) => ({ ...u, captured: captured.has(u.ident) })),
        count,
        fixed,
      ),
    );
  }
  await replayForward(walks.map((w) => w.walk));

  for (const { id, shown, walk } of walks)
    out.set(
      id,
      shown.map((d) => walk.found.get(d.id) ?? readingOf(d, null, null)),
    );
  return out;
}

/**
 * A sensor not yet saved, compiled with the unit's others (replacing the one `id` names) and run
 * over the newest `limits.sensors.previewMessages` messages, oldest first. Null when there is
 * no such unit. prev() at the first message reads the message before it, as the chart does.
 */
export async function previewSensor(
  vehicleId: string,
  body: unknown,
): Promise<SensorPreview | { error: string } | null> {
  const unit = await unitSource(vehicleId);
  if (!unit) return null;
  const { ident, protocol } = unit;
  // The body is a sensor's and the id of the one it replaces; the sensor's part admits no other field.
  const { id: named, ...fields } = (body ?? {}) as { id?: unknown };
  const draft = draftOf(fields);
  if ('error' in draft) return draft;
  if (named !== undefined && typeof named !== 'string') return { error: 'id: a sensor id is text' };
  const def = { ...draft, id: named ?? 'draft' };
  const others = (await sensorsOf([vehicleId])).get(vehicleId) ?? [];
  const set = compileSet([...others.filter((d) => d.id !== def.id), def]);
  if ('error' in set) return set;
  const rows = [
    ...((await readPage([{ ident, before: null }], limits.sensors.previewMessages)).get(ident) ??
      []),
  ];
  rows.reverse();
  const [inputs = []] = await inputsFor([
    { ident, set, rows, captured: protocol === 'n9m' && usesCaptured(set) },
  ]);
  const values = await evaluateSpan(ident, set, inputs, {
    captured: protocol === 'n9m' && usesCaptured(set),
  });
  return {
    points: inputs.map((m, i) => {
      const value = values[i]?.get(def.id) ?? null;
      const reading = readingOf(def, value, m.at);
      return { at: m.at.toISOString(), value, text: reading.value, state: reading.state };
    }),
  };
}
