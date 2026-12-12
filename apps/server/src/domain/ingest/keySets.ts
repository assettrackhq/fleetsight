// Which keys each message carried: the distinct sets of a unit's messages live in `param_keys`, and
// a telemetry row names its set by id.

import { createHash } from 'node:crypto';
import type { IngestPosition } from '@fleetsight-core/contract';
import { sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { paramKeys } from '../../db/schema.js';
import type { Tx } from '../fleet/index.js';

/// Satellites arrive beside the params, not in them, and count only when the message had them.
export function keysOf(p: IngestPosition): string[] {
  const keys = Object.keys(p.params ?? {});
  if (p['position.satellites'] !== undefined) keys.push('position.satellites');
  return keys.sort();
}

export const keySetKey = (keys: string[]): string => [...keys].sort().join('\u0000');

export const digestOf = (keys: string[]): string =>
  createHash('md5').update(keySetKey(keys)).digest('hex');

type Found = { id: number; ident: string; digest: string };

/// The id of each set, keyed by `${ident}\u0000${digest}`. Looks the sets up first and inserts only
/// the missing ones: `on conflict do update` would rewrite the same rows on every batch and spend an
/// identity value per conflicting row.
export async function keySetIds(
  tx: Tx,
  sets: { ident: string; keys: string[] }[],
): Promise<Map<string, number>> {
  const wanted = new Map<string, { ident: string; digest: string; keys: string[] }>();
  for (const { ident, keys } of sets) {
    const digest = digestOf(keys);
    wanted.set(`${ident}\u0000${digest}`, { ident, digest, keys: [...keys].sort() });
  }
  const ids = new Map<string, number>();
  const keep = (rows: Found[]) => {
    for (const r of rows) ids.set(`${r.ident}\u0000${r.digest}`, r.id);
  };
  const lookUp = async (list: { ident: string; digest: string }[]) =>
    keep(
      await tx
        .select({ id: paramKeys.id, ident: paramKeys.ident, digest: paramKeys.digest })
        .from(paramKeys)
        .where(
          sql`(${paramKeys.ident}, ${paramKeys.digest}) in (${sql.join(
            list.map((s) => sql`(${s.ident}, ${s.digest})`),
            sql`, `,
          )})`,
        ),
    );
  if (wanted.size === 0) return ids;
  await lookUp([...wanted.values()]);

  const missing = [...wanted].filter(([key]) => !ids.has(key)).map(([, set]) => set);
  for (let from = 0; from < missing.length; from += limits.ingest.rowsPerInsert) {
    keep(
      await tx
        .insert(paramKeys)
        .values(missing.slice(from, from + limits.ingest.rowsPerInsert))
        .onConflictDoNothing()
        .returning({ id: paramKeys.id, ident: paramKeys.ident, digest: paramKeys.digest }),
    );
  }
  /// Another writer inserted these between the look-up and the insert.
  const raced = missing.filter((s) => !ids.has(`${s.ident}\u0000${s.digest}`));
  if (raced.length) await lookUp(raced);
  /// A row stored without its set would read as carrying every key, so a set not found fails the batch.
  if (ids.size !== wanted.size)
    throw new Error('param_keys: a key set was neither found nor inserted');
  return ids;
}
