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
        or ${start.at} >= e.at - ((e.trigger ->> 'duration')::double precision * interval '1 second')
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
