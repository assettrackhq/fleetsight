// Who was in a zone and for how long: the engine's closed visits, and the ones still open in its
// state, which have no interval row until the unit leaves.
import type { ZoneVisit } from '@fleetsight-core/contract';
import { sql } from 'drizzle-orm';
import { rowsOf } from '../../db/client.js';
import { VISIT_TYPE } from './zones.js';

export type VisitWindow = { from?: Date; to?: Date; q?: string; offset: number; limit: number };

type Found = {
  unit_id: string;
  unit_name: string;
  zone_name: string;
  began: Date | string;
  ended: Date | string | null;
};

/**
 * One zone's visits, newest first, with how many match. `from` keeps the ones that end after it, an
 * open one always; `to` the ones that begin before it; `q` the units whose name holds it.
 */
export async function zoneVisits(
  zoneId: string,
  { from, to, q, offset, limit }: VisitWindow,
  now = new Date(),
): Promise<{ visits: ZoneVisit[]; total: number }> {
  const state = `interval:${VISIT_TYPE}`;
  const after = from?.toISOString() ?? null;
  const before = to?.toISOString() ?? null;
  const named = q?.trim().toLowerCase() || null;
  const matching = sql`
    with visit as (
      select vehicle_id as unit_id, "begin" as began, "end" as ended from "interval"
        where type = ${VISIT_TYPE} and partition_key = ${zoneId}
      union all
      select device_key, (state -> ${zoneId} ->> 'openedAt')::timestamptz, null from calc_state
        where name = ${state} and state -> ${zoneId} ->> 'openedAt' is not null
          and (expires_at is null or expires_at > now())
    )
    select v.unit_id, u.name as unit_name, z.name as zone_name, v.began, v.ended
      from visit v join vehicle u on u.id = v.unit_id join zone z on z.id = ${zoneId}
      where (${after}::timestamptz is null or coalesce(v.ended, 'infinity') > ${after}::timestamptz)
        and (${before}::timestamptz is null or v.began < ${before}::timestamptz)
        and (${named}::text is null or strpos(lower(u.name), ${named}::text) > 0)`;
  const [rows, counted] = await Promise.all([
    rowsOf<Found>(
      sql`${matching} order by v.began desc, v.unit_id limit ${limit} offset ${offset}`,
    ),
    rowsOf<{ total: number }>(sql`select count(*)::int as total from (${matching}) matched`),
  ]);
  const at = (value: Date | string) => new Date(value);
  return {
    total: counted[0]?.total ?? 0,
    visits: rows.map((row) => {
      const entered = at(row.began);
      const left = row.ended === null ? null : at(row.ended);
      return {
        unitId: row.unit_id,
        unitName: row.unit_name,
        zoneId,
        zoneName: row.zone_name,
        enteredAt: entered.toISOString(),
        leftAt: left?.toISOString() ?? null,
        dwellS: Math.max(0, Math.round(((left ?? now).getTime() - entered.getTime()) / 1000)),
      };
    }),
  };
}
