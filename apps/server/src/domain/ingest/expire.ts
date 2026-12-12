// Positions and sensor changes past the install's retention days.
import { sql } from 'drizzle-orm';
import { deleteInBites } from '../../db/bites.js';
import { sensorChange, telemetry } from '../../db/schema.js';

export async function dropPositionsBefore(cut: Date): Promise<number> {
  const positions = await deleteInBites(
    (bite) => sql`
      delete from ${telemetry}
      where (${telemetry.ident}, ${telemetry.at}) in (
        select t.ident, t.at from ${telemetry} t where t.at < ${cut} limit ${bite}
      )`,
  );
  // The last change before the cut stays: it is the value the first kept message reads. Only rows
  // before the cut can be older than that last change, so the walk never leaves them.
  await deleteInBites(
    (bite) => sql`
      delete from ${sensorChange}
      where (${sensorChange.ident}, ${sensorChange.key}, ${sensorChange.at}) in (
        select c.ident, c.key, c.at from ${sensorChange} c
        where c.at < ${cut}
          and c.at < (
            select max(s.at) from ${sensorChange} s
            where s.ident = c.ident and s.key = c.key and s.at < ${cut}
          )
        limit ${bite}
      )`,
  );
  return positions;
}
