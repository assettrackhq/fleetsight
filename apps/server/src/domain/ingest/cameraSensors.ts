// What a unit's Storage and Lens covered sensors read on the live feed, kept on the unit for its
// camera status as the Mileage reading is for its odometer.
import { inArray, sql } from 'drizzle-orm';
import type { VehicleMessages } from '../../adapters/engine/index.js';
import { db } from '../../db/client.js';
import { vehicle } from '../../db/schema.js';
import { CAMERA_TYPES, compileSet, feeding, sdStateOf, sensorsOf } from '../sensors/index.js';
import { windowRows } from './engineInputs.js';
import { inputsFor } from './lookBack.js';
import { runSpan } from './seed.js';

/**
 * Each sensor's newest value among these messages, a fix or not, when it is newer than every fix
 * stored before them: a Storage sensor's as the card state, unknown until one reads anything; each
 * Lens covered sensor's as its channel covered or clear, a channel not read keeping its state. A
 * state already held keeps its onset. Runs inside the engine's queue, which makes the read of the
 * stored states and the write one step.
 */
export async function keepCamera(
  entries: VehicleMessages[],
  prior: Map<string, { at: Date }>,
): Promise<void> {
  const defs = await sensorsOf(entries.map((e) => e.vehicleId));
  const units = entries.flatMap((entry) => {
    const fed = feeding(defs.get(entry.vehicleId) ?? [], CAMERA_TYPES);
    const set = compileSet(fed);
    const [first, last] = [entry.messages[0], entry.messages.at(-1)];
    // A stored set that does not compile cannot come through the API; it reads nothing.
    if (!first?.ident || !last || fed.length === 0 || 'error' in set) return [];
    const after = prior.get(first.ident)?.at;
    return [{ id: entry.vehicleId, ident: first.ident, fed, set, first, last, after }];
  });
  if (units.length === 0) return;
  const rows = await windowRows(
    units.map((u) => ({
      ident: u.ident,
      from: u.first.timestamp,
      to: u.last.timestamp,
      fixed: false,
    })),
  );
  const inputs = await inputsFor(
    units.map((u, i) => ({ ident: u.ident, set: u.set, rows: rows[i] ?? [] })),
  );
  const stored = new Map(
    (
      await db
        .select({ id: vehicle.id, sd: vehicle.sensorSd, covered: vehicle.sensorCovered })
        .from(vehicle)
        .where(
          inArray(
            vehicle.id,
            units.map((u) => u.id),
          ),
        )
    ).map((row) => [row.id, row]),
  );

  const kept = [];
  for (const [i, u] of units.entries()) {
    const span = inputs[i] ?? [];
    const { values } = await runSpan(u.ident, u.set, span);
    const newest = (id: string) => {
      for (let j = span.length - 1; j >= 0; j -= 1) {
        const at = span[j]?.at;
        if (!at || (u.after && at <= u.after)) return undefined;
        const value = values[j]?.get(id);
        if (value !== null && value !== undefined) return { value, at };
      }
      return undefined;
    };
    const was = stored.get(u.id);
    const storage = u.fed.find((d) => d.type === 'storage');
    const card = storage && newest(storage.id);
    const lenses = u.fed.filter((d) => d.type === 'lensCovered');
    const covered: Record<string, string> = { ...(was?.covered ?? {}) };
    for (const lens of lenses) {
      const read = newest(lens.id);
      const channel = String(lens.channel);
      if (read?.value === 1) covered[channel] ??= read.at.toISOString();
      else if (read) delete covered[channel];
    }
    kept.push({
      id: u.id,
      sd: storage ? (card ? sdStateOf(storage, card.value) : (was?.sd ?? 'unknown')) : null,
      sd_at: card?.at.toISOString() ?? null,
      covered: lenses.length > 0 ? covered : null,
    });
  }
  /// SET reads the row as it was, so a card state already held keeps its onset.
  await db.execute(sql`
    update ${vehicle} set sensor_sd = n.sd, sensor_covered = n.covered,
      sensor_sd_since = case when ${vehicle.sensorSd} is distinct from n.sd then n.sd_at else ${vehicle.sensorSdSince} end
    from jsonb_to_recordset(${JSON.stringify(kept)}::jsonb) as n(id text, sd text, sd_at timestamptz, covered jsonb)
    where ${vehicle.id} = n.id`);
}
