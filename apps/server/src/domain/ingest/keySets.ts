// Which keys each message carried: the distinct sets of a unit's messages live in `param_keys`, and
// a telemetry row names its set by id.

import { createHash } from 'node:crypto';
import type { IngestPosition } from '@fleetsight-core/contract';
import { sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { paramKeys } from '../../db/schema.js';
import { NAMED, namedOf } from '../core/index.js';
import type { Tx } from '../fleet/index.js';

/// Satellites arrive beside the params, not in them, and count only when the message had them. A
/// named key whose value its column cannot hold stores the column's default, so it is not carried.
export function keysOf(p: IngestPosition): string[] {
  const named = namedOf(p);
  const dropped = new Set<string>([
    ...(named.acc === undefined ? [NAMED.ignition] : []),
    ...(named.odometerKm === undefined ? [NAMED.mileage] : []),
    ...(named.rssi === undefined ? [NAMED.signal] : []),
  ]);
  const keys = Object.keys(p.params ?? {}).filter((k) => !dropped.has(k));
  if (p['position.satellites'] !== undefined) keys.push('position.satellites');
  return keys.sort();
}

export const keySetKey = (keys: string[]): string => [...keys].sort().join('\u0000');

export const digestOf = (keys: string[]): string =>
  createHash('md5').update(keySetKey(keys)).digest('hex');

type Found = { id: number; ident: string; digest: string };

const setKey = (ident: string, digest: string) => `${ident}\u0000${digest}`;

/// The id `keySetIds` found for the keys this message carried.
export const keySetIdOf = (ids: Map<string, number>, p: IngestPosition): number | undefined =>
  ids.get(setKey(p.ident, digestOf(keysOf(p))));

/// The id of each set, keyed for `keySetIdOf`. Looks the sets up first and inserts only the missing
/// ones: `on conflict do update` would rewrite the same rows on every batch and spend an identity
/// value per conflicting row. Both run in statements of `limits.ingest.rowsPerInsert` sets, so no
/// batch passes the parameter limit of one statement.
export async function keySetIds(
  tx: Tx,
  sets: { ident: string; keys: string[] }[],
): Promise<Map<string, number>> {
  const step = limits.ingest.rowsPerInsert;
  const wanted = new Map<string, { ident: string; digest: string; keys: string[] }>();
  for (const { ident, keys } of sets) {
    const digest = digestOf(keys);
    wanted.set(setKey(ident, digest), { ident, digest, keys: [...keys].sort() });
  }
  const ids = new Map<string, number>();
  const keep = (rows: Found[]) => {
    for (const r of rows) ids.set(setKey(r.ident, r.digest), r.id);
  };
  const lookUp = async (list: { ident: string; digest: string }[]) => {
    for (let from = 0; from < list.length; from += step)
      keep(
        await tx
          .select({ id: paramKeys.id, ident: paramKeys.ident, digest: paramKeys.digest })
          .from(paramKeys)
          .where(
            sql`(${paramKeys.ident}, ${paramKeys.digest}) in (${sql.join(
              list.slice(from, from + step).map((s) => sql`(${s.ident}, ${s.digest})`),
              sql`, `,
            )})`,
          ),
      );
  };
  await lookUp([...wanted.values()]);

  const missing = [...wanted].filter(([key]) => !ids.has(key)).map(([, set]) => set);
  for (let from = 0; from < missing.length; from += step) {
    keep(
      await tx
        .insert(paramKeys)
        .values(missing.slice(from, from + step))
        .onConflictDoNothing()
        .returning({ id: paramKeys.id, ident: paramKeys.ident, digest: paramKeys.digest }),
    );
  }
  /// Another writer inserted these between the look-up and the insert.
  await lookUp(missing.filter((s) => !ids.has(setKey(s.ident, s.digest))));
  /// A row stored without its set would read as carrying every key, so a set not found fails the batch.
  if (ids.size !== wanted.size)
    throw new Error('param_keys: a key set was neither found nor inserted');
  return ids;
}
