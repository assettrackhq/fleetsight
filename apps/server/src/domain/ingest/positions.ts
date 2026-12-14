// The fixes of a gateway batch, inside `apply`'s transaction: telemetry rows, the parameters they
// carried, and where each unit now stands.

import type { IngestPosition } from '@fleetsight-core/contract';
import { sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { telemetry, vehicle } from '../../db/schema.js';
import { namedOf } from '../core/index.js';
import type { Tx } from '../fleet/index.js';
import { ms, type Part } from './ingestRows.js';
import { keySetIdOf, keySetIds, keysOf } from './keySets.js';
import { paramWriter } from './params.js';

/// The last valid fix a unit had before a batch: where the engine resumes from, and the line between
/// a point that arrives on time and one that arrives after its successors.
export type Prior = { at: Date; lat: number; lon: number };

/// What `writePositions` did: how many it was sent, the valid fixes that were new, oldest first,
/// each ident's last valid fix as it stood before the batch, every new message, a fix or not, oldest
/// first, and each ident's newest message of any kind before the batch.
export interface Written {
  count: number;
  fresh: IngestPosition[];
  prior: Map<string, Prior>;
  added: IngestPosition[];
  heardBefore: Map<string, Date>;
}

/// A receiver with no fix often reports 0,0 and calls it valid; nobody drives in the Gulf of Guinea.
function atNullIsland(p: IngestPosition): boolean {
  return Math.abs(p['position.latitude']) < 1e-3 && Math.abs(p['position.longitude']) < 1e-3;
}

/// Coordinates outside the globe and a negative or non-finite speed are a receiver's garbage.
function outOfRange(p: IngestPosition): boolean {
  return (
    !Number.isFinite(p['position.latitude']) ||
    !Number.isFinite(p['position.longitude']) ||
    Math.abs(p['position.latitude']) > 90 ||
    Math.abs(p['position.longitude']) > 180 ||
    !Number.isFinite(p['position.speed']) ||
    p['position.speed'] < 0
  );
}

export async function writePositions(tx: Tx, positions: Part<'positions'>): Promise<Written> {
  const idents = [...new Set(positions.map((p) => p.ident))];
  /// A lateral `limit 1` per ident walks the (ident, at) key backwards; `distinct on` over the same
  /// idents sorts each unit's whole history first.
  const last = idents.length
    ? (
        (await tx.execute(sql`
        select i.ident, t.at, t.lat, t.lon, a.at as heard_at
        from unnest(array[${sql.join(
          idents.map((ident) => sql`${ident}`),
          sql`, `,
        )}]::text[]) as i(ident)
        left join lateral (
          select at, lat, lon from ${telemetry}
          where ${telemetry.ident} = i.ident and ${telemetry.valid}
          order by ${telemetry.at} desc limit 1
        ) t on true
        left join lateral (
          select at from ${telemetry} where ${telemetry.ident} = i.ident
          order by ${telemetry.at} desc limit 1
        ) a on true`)) as unknown as {
          rows: {
            ident: string;
            at: Date | string | null;
            lat: number;
            lon: number;
            heard_at: Date | string | null;
          }[];
        }
      ).rows
    : [];
  const prior = new Map<string, Prior>(
    last.flatMap((row) =>
      row.at === null ? [] : [[row.ident, { at: new Date(row.at), lat: row.lat, lon: row.lon }]],
    ),
  );
  const heardBefore = new Map(
    last.flatMap((row) => (row.heard_at === null ? [] : [[row.ident, new Date(row.heard_at)]])),
  );

  const newest = Date.now() + limits.units.fixAhead;
  /// The device's word on its fix is where the server's starts: its own garbage checks come after.
  const rows = positions.map((p) => ({
    p,
    valid:
      namedOf(p).valid && !outOfRange(p) && !atNullIsland(p) && ms(p.timestamp).getTime() <= newest,
  }));
  /// A bad fix is stored too, marked: the reads that draw a position filter it out, and a report
  /// over messages is where a device's bad fixes are counted.
  const keepParams = paramWriter(tx);
  await keepParams.load(
    rows.flatMap(({ p }) => (p.params ? [{ ident: p.ident, at: ms(p.timestamp) }] : [])),
  );
  const sets = await keySetIds(
    tx,
    rows.map(({ p }) => ({ ident: p.ident, keys: keysOf(p) })),
  );
  const stored = await storeFixes(tx, rows, sets);
  keepParams.hide(
    rows.flatMap(({ p }, i) => (stored.has(i) ? [{ ident: p.ident, at: ms(p.timestamp) }] : [])),
  );

  // Last position wins per ident, so the vehicle row is written once per batch and not
  // once per point.
  const latest = new Map<string, IngestPosition>();
  // Any message is the unit talking, with a fix or without: online is about the link, not GPS.
  const heard = new Map<string, Date>();
  const fresh: IngestPosition[] = [];
  const added: IngestPosition[] = [];
  for (const [i, { p, valid }] of rows.entries()) {
    const isNew = stored.has(i);
    if (isNew) {
      await keepParams(p.ident, ms(p.timestamp), p.params);
      added.push(p);
    }
    /// A gateway clock ahead of ours would otherwise hold the unit's last-heard time in the future.
    const got = new Date(Math.min(ms(p.receivedAt).getTime(), Date.now()));
    const before = heard.get(p.ident);
    if (!before || before < got) heard.set(p.ident, got);
    if (!valid) continue;
    if (isNew) fresh.push(p);
    const seen = latest.get(p.ident);
    if (!seen || ms(seen.timestamp) < ms(p.timestamp)) latest.set(p.ident, p);
  }

  await keepParams.flush();
  await moveUnits(tx, heard, latest, prior);
  const byTime = (a: IngestPosition, b: IngestPosition) =>
    ms(a.timestamp).getTime() - ms(b.timestamp).getTime();
  return {
    count: positions.length,
    fresh: fresh.sort(byTime),
    prior,
    added: added.sort(byTime),
    heardBefore,
  };
}

/// Inserts every fix in statements of `limits.ingest.rowsPerInsert` rows, and answers which of them
/// were new, by index. A fix the table already holds, or an earlier one of this batch with the same
/// ident and time, inserts nothing: the first of two such fixes is the stored one.
async function storeFixes(
  tx: Tx,
  rows: { p: IngestPosition; valid: boolean }[],
  sets: Map<string, number>,
): Promise<Set<number>> {
  const keyOf = (ident: string, at: Date) => `${ident}\u0000${at.getTime()}`;
  const added = new Set<string>();
  for (let from = 0; from < rows.length; from += limits.ingest.rowsPerInsert) {
    const inserted = await tx
      .insert(telemetry)
      .values(
        rows.slice(from, from + limits.ingest.rowsPerInsert).map(({ p, valid }) => {
          const named = namedOf(p);
          return {
            ident: p.ident,
            at: ms(p.timestamp),
            lat: p['position.latitude'],
            lon: p['position.longitude'],
            speedKmh: p['position.speed'],
            headingDeg: p['position.direction'],
            altitudeM: p['position.altitude'],
            odometerKm: named.odometerKm ?? 0,
            acc: named.acc ?? false,
            satellites: p['position.satellites'] ?? 0,
            rssi: named.rssi ?? 0,
            valid,
            alarms: p.alarms ?? [],
            receivedAt: ms(p.receivedAt),
            kind: p.kind ?? null,
            keysId: keySetIdOf(sets, p),
          };
        }),
      )
      .onConflictDoNothing()
      .returning({ ident: telemetry.ident, at: telemetry.at });
    for (const row of inserted) added.add(keyOf(row.ident, row.at));
  }
  const stored = new Set<number>();
  for (const [i, { p }] of rows.entries()) {
    const key = keyOf(p.ident, ms(p.timestamp));
    if (added.delete(key)) stored.add(i);
  }
  return stored;
}

/// One statement for the batch's units: the newest valid fix of each moves its pin, and every unit
/// that spoke is seen now. A null column keeps what the vehicle had.
async function moveUnits(
  tx: Tx,
  heard: Map<string, Date>,
  latest: Map<string, IngestPosition>,
  prior: Map<string, Prior>,
): Promise<void> {
  if (heard.size === 0) return;
  const rows = [...heard].map(([ident, seenAt]) => {
    const p = latest.get(ident);
    /// A batch the gateway held back must not move the unit to where it was an hour ago.
    const last = prior.get(ident);
    const moves = p && !(last && ms(p.timestamp) <= last.at) ? p : undefined;
    const named = moves && namedOf(moves);
    return sql`(${ident}::text, ${seenAt.toISOString()}::timestamptz,
      ${moves?.['position.latitude'] ?? null}::double precision, ${moves?.['position.longitude'] ?? null}::double precision,
      ${moves?.['position.speed'] ?? null}::double precision, ${moves?.['position.direction'] ?? null}::integer,
      ${named?.odometerKm ?? null}::double precision, ${named?.acc ?? null}::boolean)`;
  });
  for (let from = 0; from < rows.length; from += limits.ingest.rowsPerInsert) {
    await tx.execute(sql`
      update ${vehicle} set
        camera_online = case
          when ${vehicle.lastSeenAt} is null or ${vehicle.lastSeenAt} <= u.seen_at then true
          else ${vehicle.connected} end,
        camera_last_active_at = greatest(${vehicle.lastActiveAt}, u.seen_at),
        last_seen_at = greatest(${vehicle.lastSeenAt}, u.seen_at),
        lat = coalesce(u.lat, ${vehicle.lat}),
        lon = coalesce(u.lon, ${vehicle.lon}),
        speed_kmh = coalesce(u.speed_kmh, ${vehicle.speedKmh}),
        heading_deg = coalesce(u.heading_deg, ${vehicle.headingDeg}),
        odometer_km = coalesce(u.odometer_km, ${vehicle.odometerKm}),
        acc = coalesce(u.acc, ${vehicle.acc})
      from (values ${sql.join(rows.slice(from, from + limits.ingest.rowsPerInsert), sql`, `)})
        as u(ident, seen_at, lat, lon, speed_kmh, heading_deg, odometer_km, acc)
      where ${vehicle.ident} = u.ident`);
  }
}
