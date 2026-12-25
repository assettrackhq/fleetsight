import { inArray } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { alert } from '../../db/schema.js';
import { alertDriverMatches } from './drivers.js';
import type { Firing } from './fire.js';

/** The driver roster is on the record's own message, so this gate is identical for live/replay. */
export async function scopedFirings(firings: Firing[]): Promise<Firing[]> {
  const ids = [...new Set(firings.map((one) => one.alertId))];
  const rules = ids.length
    ? await db
        .select({ id: alert.id, units: alert.units })
        .from(alert)
        .where(inArray(alert.id, ids))
    : [];
  const byId = new Map(rules.map((one) => [one.id, one]));
  const out: Firing[] = [];
  for (const one of firings) {
    const rule = byId.get(one.alertId);
    if (rule && (await alertDriverMatches(rule.units, one.t.vehicleId, one.t.timestamp)))
      out.push(one);
  }
  return out;
}
