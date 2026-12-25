import type { AlertRow } from '../../db/schema.js';
import { alertDriverMatches } from './drivers.js';
import type { Firing } from './fire.js';

/** The driver roster is on the record's own message, so this gate is identical for live/replay. */
export async function scopedFirings(firings: Firing[], rules: AlertRow[]): Promise<Firing[]> {
  const byId = new Map(rules.map((one) => [one.id, one]));
  const out: Firing[] = [];
  for (const one of firings) {
    const rule = byId.get(one.alertId);
    if (rule && (await alertDriverMatches(rule.units, one.t.vehicleId, one.t.timestamp)))
      out.push(one);
  }
  return out;
}
