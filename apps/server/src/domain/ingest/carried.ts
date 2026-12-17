// Whether a unit ever carried a key, for the look-back: a sensor nothing ever carried reads N/A at
// once, and one only rows stored before key sets can give starts its walk at the newest of them.
import { sql } from 'drizzle-orm';
import { rowsOf } from '../../db/client.js';
import { paramKeys, sensorChange, telemetry } from '../../db/schema.js';
import { NAMED } from '../core/index.js';
import { ALWAYS, FIX, FIXED, OVERLAY } from './along.js';

/** What a unit ever carried, as `carriedBy` found it. */
export interface Carried {
  /** Whether any of its messages carried the key. */
  has: (key: string) => boolean;
  /** Whether a message stored with a key set can carry the key. */
  keyed: (key: string) => boolean;
  /** Just above its newest message stored before key sets; null when it has none. */
  aboveLegacy: Date | null;
}

/**
 * Whether each unit ever carried each parameter, in at most two statements whatever the history:
 * its key sets, its newest row stored before key sets (all such rows are older than any keyed one)
 * and whether any message had a fix (the fix keys come from nothing else), then, for a unit that
 * has such rows, a probe of `sensor_change` per key outside the columns.
 */
export async function carriedBy(idents: string[], wanted: string[]): Promise<Map<string, Carried>> {
  // Materialized so the two laterals run once per unit, not once per key set.
  const found = await rowsOf<{
    ident: string;
    keys: string[] | null;
    legacy: Date | string | null;
    fix: boolean;
  }>(sql`
    with u as materialized (
      select u.ident, legacy.at as legacy, fixed.fix
      from jsonb_array_elements_text(${JSON.stringify(idents)}::jsonb) as u(ident)
      left join lateral (
        select t.at from ${telemetry} t
        where t.ident = u.ident and t.keys_id is null order by t.at desc limit 1
      ) legacy on true
      cross join lateral (
        select exists (select 1 from ${telemetry} t where t.ident = u.ident and t.valid) as fix
      ) fixed
    )
    select u.ident, p.keys, u.legacy, u.fix
    from u left join ${paramKeys} p on p.ident = u.ident`);
  const keys = new Map(idents.map((i) => [i, new Set<string>(['position.valid'])]));
  const keyed = new Map(idents.map((i) => [i, new Set<string>(ALWAYS)]));
  const legacy = new Map<string, Date>();
  const fix = new Set<string>();
  for (const r of found) {
    for (const k of r.keys ?? []) {
      keys.get(r.ident)?.add(k);
      keyed.get(r.ident)?.add(k);
      // A message that sent `position.valid` has its fix kept in a column.
      if (k === NAMED.valid) {
        keys.get(r.ident)?.add(FIX);
        keyed.get(r.ident)?.add(FIX);
      }
    }
    // Stamps hold milliseconds, so one more is above the row and below any later one.
    if (r.legacy !== null) legacy.set(r.ident, new Date(new Date(r.legacy).getTime() + 1));
    if (r.fix) fix.add(r.ident);
  }
  for (const i of legacy.keys())
    for (const k of OVERLAY) if (!FIXED.includes(k)) keys.get(i)?.add(k);
  for (const i of fix) for (const k of FIXED) keys.get(i)?.add(k);
  const probe = [...new Set(wanted)].filter((k) => !OVERLAY.includes(k));
  if (legacy.size > 0 && probe.length > 0) {
    const changed = await rowsOf<{ ident: string; key: string }>(sql`
      select i.ident, k.key
      from jsonb_array_elements_text(${JSON.stringify([...legacy.keys()])}::jsonb) as i(ident)
      cross join jsonb_array_elements_text(${JSON.stringify(probe)}::jsonb) as k(key)
      where exists (select 1 from ${sensorChange} s where s.ident = i.ident and s.key = k.key)`);
    for (const r of changed) keys.get(r.ident)?.add(r.key);
  }
  return new Map(
    idents.map((i) => [
      i,
      {
        has: (p: string) => keys.get(i)?.has(p) ?? false,
        keyed: (p: string) => keyed.get(i)?.has(p) ?? false,
        aboveLegacy: legacy.get(i) ?? null,
      },
    ]),
  );
}
