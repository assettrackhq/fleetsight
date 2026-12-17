// Telemetry's `acc`, `odometer_km` and `rssi` as caches of what the unit's sensors read.
import { sql } from 'drizzle-orm';
import type { VehicleMessages } from '../../adapters/engine/index.js';
import { db } from '../../db/client.js';
import { paramKeys, telemetry, vehicle } from '../../db/schema.js';
import { NAMED } from '../core/index.js';

/// What a message's Ignition (else the protocol's) and Signal sensors read, by ident and time.
export interface Read {
  acc?: boolean;
  rssi?: number;
}

/**
 * Writes what the Ignition (else the protocol's, `ACC`), Mileage and Signal sensors read into
 * telemetry's `acc`, `odometer_km` and `rssi`, which the board, `telemetry_driving` and the engine's
 * job context read, and the newest fix's ignition and odometer, when above 0, onto the unit's row,
 * which the fleet report reads when the Mileage sensor has no reading. A column a message's key set
 * names the old way (or that has no key set) holds what the device sent, the only copy the sensors
 * read it from, and is left as it is.
 */
export async function keepColumns(
  entries: VehicleMessages[],
  read: Map<string, Read>,
): Promise<void> {
  const rows = entries.flatMap((e) =>
    e.messages.map((m) => {
      const r = read.get(`${m.ident}\u0000${m.timestamp.getTime()}`);
      return {
        ident: m.ident,
        at: m.timestamp.toISOString(),
        acc: r?.acc ?? false,
        km: m.mileage ?? 0,
        rssi: r?.rssi ?? 0,
      };
    }),
  );
  if (rows.length === 0) return;
  const sent = (key: string) => sql`(t.keys_id is null or ${key} = any(k.keys))`;
  await db.execute(sql`
    with n as (
      select n.ident, n.at,
        case when ${sent(NAMED.ignition)} then t.acc else n.acc end as acc,
        case when ${sent(NAMED.mileage)} then t.odometer_km else n.km end as km,
        case when ${sent(NAMED.signal)} then t.rssi else n.rssi end as rssi
      from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as n(ident text, at timestamptz, acc boolean, km float8, rssi integer)
      join ${telemetry} t on t.ident = n.ident and t.at = n.at
      left join ${paramKeys} k on k.id = t.keys_id)
    update ${telemetry} t set acc = n.acc, odometer_km = n.km, rssi = n.rssi from n
    where t.ident = n.ident and t.at = n.at
      and (t.acc, t.odometer_km, t.rssi) is distinct from (n.acc, n.km, n.rssi)`);
  const idents = [...new Set(rows.map((r) => r.ident))];
  await db.execute(sql`
    update ${vehicle} v set acc = coalesce((select t.acc from ${telemetry} t
      where t.ident = v.ident and t.valid order by t.at desc limit 1), v.acc),
    odometer_km = coalesce((select case when t.odometer_km > 0 then t.odometer_km end from ${telemetry} t
      where t.ident = v.ident and t.valid order by t.at desc limit 1), v.odometer_km)
    where v.ident in (${sql.join(
      idents.map((i) => sql`${i}`),
      sql`, `,
    )})`);
}
