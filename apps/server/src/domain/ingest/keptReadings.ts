// The readings a unit shows from its last message on rather than from history: its Mileage
// sensor's as the odometer, its Storage sensor's as the card state and its Lens covered sensors'
// as the lenses. The live feed keeps them on the unit's row.
import type { SensorDef } from '@routly/contract';
import { eq, sql } from 'drizzle-orm';
import type { VehicleMessages } from '../../adapters/engine/index.js';
import { db } from '../../db/client.js';
import { batchQueue, vehicle } from '../../db/schema.js';
import { cameraMoments, cameraRows, type Moment } from '../alerts/index.js';
import {
  CAMERA_TYPES,
  compileSet,
  feeding,
  type SensorDefs,
  type SensorValue,
  sdStateOf,
  sensorsOf,
} from '../sensors/index.js';
import { windowRows } from './engineInputs.js';
import { inputsFor } from './lookBack.js';
import { runSpan } from './seed.js';

const KEPT = ['mileage', ...CAMERA_TYPES];

/**
 * The newest value of a series and when its run began: the oldest message, back to the last one
 * that read otherwise, that read it. A message that reads nothing neither ends nor starts a run.
 */
function newestRun<T>(series: (T | null)[], ats: Date[]): { value: T; since: Date } | null {
  let found: { value: T; since: Date } | null = null;
  for (let j = series.length - 1; j >= 0; j -= 1) {
    const value = series[j] ?? null;
    const at = ats[j];
    if (value === null || !at) continue;
    if (found && found.value !== value) break;
    found = { value, since: at };
  }
  return found;
}

/// Per channel, covered when any of its sensors reads on, clear when those that read say off.
function channelSeries(lenses: SensorDef[], values: Map<string, SensorValue>[]) {
  const channels = new Map<string, (boolean | null)[]>();
  for (const channel of new Set(lenses.map((d) => String(d.channel)))) {
    const own = lenses.filter((d) => String(d.channel) === channel);
    channels.set(
      channel,
      values.map((now) => {
        const read = own.map((d) => now.get(d.id) ?? null).filter((v) => v !== null);
        return read.length === 0 ? null : read.includes(1);
      }),
    );
  }
  return channels;
}

/**
 * Each unit's readings over every message of the batch, a fix or not, newer than every message
 * stored before it: a message older than that changes nothing. A Mileage reading of 0 is none, as
 * the column stores it. The card is unknown until its sensor reads anything, and a channel no
 * message read keeps its state. A state already held keeps its onset; a new one dates from its
 * newest run. Runs inside the engine's queue, which makes the read of the stored states and the
 * write one step. Nothing is read for a unit without these sensors. Answers the camera reasons
 * this began or cleared, which with `seq` are added to that queue row's owed moments in the same
 * transaction as the write: a firing that fails after it is fired when the batch is repaid.
 */
export async function keepReadings(
  entries: VehicleMessages[],
  storedBefore: Map<string, Date>,
  seq?: number,
  known?: SensorDefs,
): Promise<Moment[]> {
  const defs = known ?? (await sensorsOf(entries.map((e) => e.vehicleId)));
  const units = entries.flatMap((entry) => {
    const fed = feeding(defs.get(entry.vehicleId) ?? [], KEPT);
    const set = compileSet(fed);
    const [first, last] = [entry.messages[0], entry.messages.at(-1)];
    // A stored set that does not compile cannot come through the API; it reads nothing.
    if (!first?.ident || !last || fed.length === 0 || 'error' in set) return [];
    const before = storedBefore.get(first.ident);
    if (before && last.timestamp <= before) return [];
    /// Stored at the millisecond, so the one after `before` is the first message newer than it.
    const from = before ? new Date(before.getTime() + 1) : first.timestamp;
    return [{ id: entry.vehicleId, ident: first.ident, fed, set, from, to: last.timestamp }];
  });
  if (units.length === 0) return [];
  const rows = await windowRows(
    units.map(({ ident, from, to }) => ({ ident, from, to, fixed: false })),
  );
  const inputs = await inputsFor(
    units.map((u, i) => ({ ident: u.ident, set: u.set, rows: rows[i] ?? [] })),
  );
  const stored = await cameraRows(units.map((u) => u.id));

  const kept: {
    id: string;
    km: number | null;
    sd: string | null;
    sd_at: string | null;
    covered: Record<string, string> | null;
  }[] = [];
  /// When each channel's lens was last uncovered: the start of its newest uncovered run.
  const uncovered = new Map<string, Date>();
  for (const [i, u] of units.entries()) {
    const span = inputs[i] ?? [];
    const ats = span.map((m) => m.at);
    /// Bounded: a value the look back cannot decide reads nothing and keeps the stored state, which
    /// already holds what the history before the batch read.
    const { values } = await runSpan(u.ident, u.set, span, { bounded: true });
    const was = stored.get(u.id);
    const of = (type: string) => u.fed.find((d) => d.type === type);

    const mileage = of('mileage');
    const km =
      mileage &&
      newestRun(
        values.map((now) => {
          const v = now.get(mileage.id);
          return typeof v === 'number' && v > 0 ? v : null;
        }),
        ats,
      );

    const storage = of('storage');
    const card =
      storage &&
      newestRun(
        values.map((now) => {
          const v = now.get(storage.id) ?? null;
          return v === null ? null : sdStateOf(storage, v);
        }),
        ats,
      );

    const lenses = u.fed.filter((d) => d.type === 'lensCovered');
    const covered: Record<string, string> = { ...(was?.sensorCovered ?? {}) };
    for (const [channel, series] of channelSeries(lenses, values)) {
      const run = newestRun(series, ats);
      if (run?.value) covered[channel] ??= run.since.toISOString();
      else if (run) {
        delete covered[channel];
        uncovered.set(`${u.id}:${channel}`, run.since);
      }
    }
    kept.push({
      id: u.id,
      km: km?.value ?? null,
      sd: storage ? (card?.value ?? was?.sensorSd ?? 'unknown') : null,
      sd_at: card?.since.toISOString() ?? null,
      covered: lenses.length > 0 ? covered : null,
    });
  }
  const newest = new Map(units.map((u) => [u.id, u.to]));
  return await db.transaction(async (tx) => {
    /// SET reads the row as it was, so a card state already held keeps its onset.
    await tx.execute(sql`
      update ${vehicle} set mileage_km = coalesce(n.km, ${vehicle.mileageKm}),
        sensor_sd = n.sd, sensor_covered = n.covered,
        sensor_sd_since = case when ${vehicle.sensorSd} is distinct from n.sd then n.sd_at else ${vehicle.sensorSdSince} end
      from jsonb_to_recordset(${JSON.stringify(kept)}::jsonb) as n(id text, km float8, sd text, sd_at timestamptz, covered jsonb)
      where ${vehicle.id} = n.id`);
    const moments = cameraMoments(
      stored,
      [...(await cameraRows(units.map((u) => u.id))).values()],
      (row, reason) =>
        uncovered.get(`${row.id}:${reason.channel}`) ?? newest.get(row.id) ?? new Date(),
    );
    if (seq !== undefined && moments.length > 0)
      await tx
        .update(batchQueue)
        .set({
          owed: sql`jsonb_set(${batchQueue.owed}, '{moments}', coalesce(${batchQueue.owed} -> 'moments', '[]'::jsonb) || ${JSON.stringify(moments)}::jsonb)`,
        })
        .where(eq(batchQueue.seq, seq));
    return moments;
  });
}
