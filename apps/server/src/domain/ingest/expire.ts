// Positions and sensor changes past the install's retention days.
import { sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { changed, db } from '../../db/client.js';
import { sensorChange, telemetry } from '../../db/schema.js';

/// Both tables are deleted a bite at a time: one statement over a long outage's worth of rows would
/// hold the one writable connection for the whole delete.
export async function dropPositionsBefore(cut: Date): Promise<number> {
  const bite = limits.retention.batch;
  let positions = 0;
  for (;;) {
    const n = changed(
      await db.execute(sql`
        delete from ${telemetry}
        where (${telemetry.ident}, ${telemetry.at}) in (
          select t.ident, t.at from ${telemetry} t where t.at < ${cut} limit ${bite}
        )`),
    );
    positions += n;
    if (n < bite) break;
  }
  // The last change before the cut stays: it is the value the first kept message reads. Only rows
  // before the cut can be older than that last change, so the walk never leaves them.
  for (;;) {
    const n = changed(
      await db.execute(sql`
        delete from ${sensorChange}
        where (${sensorChange.ident}, ${sensorChange.key}, ${sensorChange.at}) in (
          select c.ident, c.key, c.at from ${sensorChange} c
          where c.at < ${cut}
            and c.at < (
              select max(s.at) from ${sensorChange} s
              where s.ident = c.ident and s.key = c.key and s.at < ${cut}
            )
          limit ${bite}
        )`),
    );
    if (n < bite) break;
  }
  return positions;
}
