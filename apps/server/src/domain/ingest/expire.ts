// Positions and sensor changes past the install's retention days.
import { sql } from 'drizzle-orm';
import { deleteInBites } from '../../db/bites.js';
import { sensorChange, telemetry } from '../../db/schema.js';

export async function dropPositionsBefore(cut: Date): Promise<number> {
  // By ctid: the bite is found through the BRIN on `at`, and joining it back on (ident, at) left
  // the planner a hash join over every row of telemetry, once per bite.
  // Connectivity reads the last message before a silence to find its end. Keep only the newest
  // message before the cut, as below for a sensor's last change, so a longer outage still has it.
  const positions = await deleteInBites(
    (bite) => sql`
      delete from ${telemetry}
      where ctid = any(array(
        select t.ctid from ${telemetry} t
        where t.at < ${cut}
          and t.at < (
            select max(kept.at) from ${telemetry} kept
            where kept.ident = t.ident and kept.at < ${cut}
          )
        limit ${bite}
      ))`,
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
