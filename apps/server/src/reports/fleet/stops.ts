// The fleet's stops: the engine's short stops and its parkings, each where the unit stood, by the
// zone it stood in and the street address the install knows for the spot.
import { dayIn } from '../day.js';
import type { Raw, Scope } from '../engine/index.js';
import { type Spot, zoneNamer } from './zones.js';

type Query = (sql: string, params: unknown[]) => Promise<Raw[]>;
/// The street address at each spot, or null where none is known yet; the install hands it in.
export type Addresses = (spots: Spot[]) => Promise<(string | null)[]>;

const marks = (ids: string[]) => ids.map((_, at) => `$${at + 1}`).join(', ');
const ms = (column: string) => `(extract(epoch from ${column}) * 1000)::float8`;

/**
 * One row per stop or parking the engine closed that overlaps the window; one still open has no
 * row yet. The spot is the unit's last fix at or before the stop ended: it has not moved since, and
 * a unit that sends nothing with the ignition off is placed where it arrived.
 */
export async function stopRows(
  query: Query,
  addresses: Addresses,
  { ids, start, end, zone }: Scope,
): Promise<Raw[]> {
  const rows = await query(
    `select i.vehicle_id as "unitId", i.type as kind, ${ms('i."begin"')} as began,
        ${ms('i."end"')} as ended, f.lat, f.lon
      from "interval" i join vehicle v on v.id = i.vehicle_id
      left join lateral (
        select t.lat, t.lon from telemetry t
        where t.ident = v.ident and t.valid and t.at <= i."end"
        order by t.at desc limit 1) f on true
      where i.vehicle_id in (${marks(ids)}) and i.type in ('stop', 'parking')
        and i."begin" < to_timestamp($${ids.length + 2}::float8 / 1000)
        and i."end" >= to_timestamp($${ids.length + 1}::float8 / 1000)
      order by i."begin"`,
    [...ids, start, end],
  );
  const placed = rows.filter((row) => row.lat != null && row.lon != null);
  if (placed.length === 0) return rows.map((row) => rowOf(row, { start, end, zone }));
  const spots = placed.map((row) => ({ lat: Number(row.lat), lon: Number(row.lon) }));
  const named = await zoneNamer(query, ids);
  const streets = await addresses(spots);
  const where = new Map(
    placed.map((row, i) => [
      row,
      { address: streets[i] ?? undefined, zone: named(String(row.unitId), spots[i]!) },
    ]),
  );
  return rows.map((row) => rowOf(row, { start, end, zone }, where.get(row)));
}

/// A stop that sticks out of the window counts for its time inside, as a trip does.
function rowOf(
  row: Raw,
  { start, end, zone }: Pick<Scope, 'start' | 'end' | 'zone'>,
  place?: { address: string | undefined; zone: string | undefined },
): Raw {
  const began = Number(row.began);
  const ended = Number(row.ended);
  const from = Math.max(began, start);
  return {
    unitId: String(row.unitId),
    day: dayIn(from, zone),
    kind: row.kind,
    began,
    ended,
    durationMin: Math.max(0, Math.min(ended, end) - from),
    ...(place?.address ? { address: place.address } : {}),
    ...(place?.zone ? { zone: place.zone } : {}),
  };
}
