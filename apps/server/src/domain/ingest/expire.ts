// Positions and sensor changes past the install's retention days.
import { lt, sql } from 'drizzle-orm';
import { changed, db } from '../../db/client.js';
import { sensorChange, telemetry } from '../../db/schema.js';

export async function dropPositionsBefore(cut: Date): Promise<number> {
  const positions = changed(await db.delete(telemetry).where(lt(telemetry.at, cut)));
  // The last change before the cut stays: it is the value the first kept message reads.
  await db.execute(sql`
    delete from ${sensorChange}
    where ${sensorChange.at} < (
      select max(s.at) from ${sensorChange} s
      where s.ident = ${sensorChange.ident} and s.key = ${sensorChange.key} and s.at < ${cut}
    )`);
  return positions;
}
