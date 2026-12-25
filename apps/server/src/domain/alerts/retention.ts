// Deleting firings past the install's retention, keeping an open episode's start so its end can
// still be told after the episode outlives retention.
import { lt, ne, sql } from 'drizzle-orm';
import { deleteInBites } from '../../db/bites.js';
import { alert, alertFiring } from '../../db/schema.js';

/**
 * Drops firings that happened before `cut`, their actions with them; answers how many. A start of
 * a two-edge alert stays while its own episode has no matching end, so an episode longer than
 * retention can still tell its end. Starts go before ends in each bite, so a closed pair whose
 * two rows are both old cannot lose its end before its start is selected.
 */
export function dropFiringsBefore(cut: Date): Promise<number> {
  const start = alertFiring;
  /// A later start at a re-paired end's onset proves that an older start shares its completed
  /// episode. The reconnecting start must name the same zone; null matches only another null.
  /// Whole-second Math.round loses up to half a second, inclusively, from the recorded onset.
  const samePair = sql`(
    (
      e.trigger ? 'reason'
      and e.trigger ->> 'reason' = ${start.trigger} ->> 'reason'
      and e.trigger -> 'channel' = ${start.trigger} -> 'channel'
    )
    or (
      not (e.trigger ? 'reason')
      and (
        e.trigger ->> 'duration' is null
        or abs(extract(epoch from (${start.at} - (e.at - ((e.trigger ->> 'duration')::double precision * interval '1 second'))))) <= 0.5
        or exists (
          select 1 from ${alertFiring} as p
          where p.alert_id = ${start.alertId}
            and p.vehicle_id = ${start.vehicleId}
            and p.edge = 'start'
            and p.at > ${start.at}
            and abs(extract(epoch from (p.at - (e.at - ((e.trigger ->> 'duration')::double precision * interval '1 second'))))) <= 0.5
            and not (p.trigger ? 'reason')
            and (
              (p.trigger ->> 'zoneId' is null and e.trigger ->> 'zoneId' is null)
              or p.trigger ->> 'zoneId' = e.trigger ->> 'zoneId'
            )
        )
      )
      and (
        e.trigger ->> 'zoneId' is null
        or ${start.trigger} ->> 'zoneId' = e.trigger ->> 'zoneId'
      )
    )
  )`;
  return deleteInBites(
    (bite) => sql`
      delete from ${alertFiring} where ${alertFiring.id} in (
        select ${start.id} from ${start}
        where ${lt(start.at, cut)}
          and (
            ${ne(start.edge, 'start')}
            or not exists (
              select 1 from ${alert}
              where ${alert.id} = ${start.alertId}
                and ${alert.edges} @> '["start", "end"]'::jsonb
            )
            or exists (
              select 1 from ${alertFiring} as e
              where e.alert_id = ${start.alertId}
                and e.vehicle_id = ${start.vehicleId}
                and e.edge = 'end'
                and e.at >= ${start.at}
                and ${samePair}
            )
          )
        order by case when ${start.edge} = 'start' then 0 else 1 end, ${start.at}
        limit ${bite}
      )`,
  );
}
