// Who was in a zone and for how long: the engine's closed visits, and the ones still open in its
// state, which have no interval row until the unit leaves.
import type { ZoneVisit } from '@routly/contract';
import { sql } from 'drizzle-orm';
import { SECOND_MS } from '../../config/time.js';
import { rowsOf } from '../../db/client.js';

/// The engine's name for the calculator whose intervals are visits, partitioned by zone id.
export const VISIT_TYPE = 'geofence-visit';
const STATE = `interval:${VISIT_TYPE}`;

/**
 * The visits open now, a unit and a zone each: who is inside, by the same rule as the history, so
 * a count never disagrees with the visit list. It trails the last fix by the calculator's dwell
 * (a minute in, a minute out) and, after a zone is saved, by the sweep that replays it. `now` is
 * the moment the state expiry is checked at, which a caller replaying a past time can name.
 */
export async function openVisits(now = new Date()): Promise<{ unitId: string; zoneId: string }[]> {
  return rowsOf<{ unitId: string; zoneId: string }>(sql`
    select c.device_key as "unitId", z.key as "zoneId"
      from calc_state c cross join jsonb_each(c.state) z
      join vehicle u on u.id = c.device_key
      where c.name = ${STATE} and z.value ->> 'openedAt' is not null
        and (c.expires_at is null or c.expires_at > ${now})`);
}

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
  const after = from?.toISOString() ?? null;
  const before = to?.toISOString() ?? null;
  const named = q?.trim().toLowerCase() || null;
  /// The union is the expensive half, so it is materialised once and both the count and the page
  /// read that one result. The left join keeps the total on the single null row when the page is
  /// past the end.
  const rows = await rowsOf<
    {
      [K in keyof Found]: Found[K] | null;
    } & { total: number }
  >(sql`
    with visit as (
      select vehicle_id as unit_id, "begin" as began, "end" as ended from "interval"
        where type = ${VISIT_TYPE} and partition_key = ${zoneId}
      union all
      select device_key, (state -> ${zoneId} ->> 'openedAt')::timestamptz, null from calc_state
        where name = ${STATE} and state -> ${zoneId} ->> 'openedAt' is not null
          and (expires_at is null or expires_at > ${now})
    ), matched as materialized (
      select v.unit_id, u.name as unit_name, z.name as zone_name, v.began, v.ended
        from visit v join vehicle u on u.id = v.unit_id join zone z on z.id = ${zoneId}
        where (${after}::timestamptz is null or coalesce(v.ended, 'infinity') > ${after}::timestamptz)
          and (${before}::timestamptz is null or v.began < ${before}::timestamptz)
          and (${named}::text is null or strpos(lower(u.name), ${named}::text) > 0)
    ), paged as (
      select * from matched order by began desc, unit_id limit ${limit} offset ${offset}
    )
    select p.unit_id, p.unit_name, p.zone_name, p.began, p.ended, t.total
      from (select count(*)::int as total from matched) t
      left join paged p on true
      order by p.began desc, p.unit_id`);
  const at = (value: Date | string) => new Date(value);
  return {
    total: rows[0]?.total ?? 0,
    visits: rows.flatMap((row) => {
      if (row.unit_id === null || row.unit_name === null || row.zone_name === null) return [];
      const found = row as Found;
      const entered = at(found.began);
      const left = found.ended === null ? null : at(found.ended);
      return [
        {
          unitId: found.unit_id,
          unitName: found.unit_name,
          zoneId,
          zoneName: found.zone_name,
          enteredAt: entered.toISOString(),
          leftAt: left?.toISOString() ?? null,
          dwellS: Math.max(
            0,
            Math.round(((left ?? now).getTime() - entered.getTime()) / SECOND_MS),
          ),
        },
      ];
    }),
  };
}
