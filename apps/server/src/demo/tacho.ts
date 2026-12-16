// The stand's tachographs: three units on the download schedule, one in each state the due list
// shows, and cards for the first drivers, one of them running out. No files: a download from a
// real tachograph would name another fleet's vehicles and drivers.
import { TACHO_DUE_DAYS } from '@fleetsight-core/contract';
import { DAY_MS } from '../config/time.js';
import { db } from '../db/client.js';
import { tachoUnit } from '../db/schema.js';
import { addIdent, listDrivers } from '../domain/drivers/index.js';
import { trackUnit } from '../domain/tacho/index.js';

const VU = TACHO_DUE_DAYS.vehicle;
/// Days since each unit's last download: due in two months, due this week, a few days late.
const SINCE_DOWNLOAD = [VU - 60, VU - 4, VU + 3];
const CARDS = 4;
const CARD_YEARS = 3;
const EXPIRING_DAYS = 20;

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

export async function makeTachographs(vehicleIds: string[], now = Date.now()): Promise<void> {
  if ((await db.select({ id: tachoUnit.vehicleId }).from(tachoUnit).limit(1)).length > 0) return;
  for (const [i, back] of SINCE_DOWNLOAD.entries()) {
    const vehicleId = vehicleIds[i];
    if (vehicleId) await trackUnit(vehicleId, day(now - back * DAY_MS));
  }
  const drivers = await listDrivers({ offset: 0, limit: CARDS });
  if ('error' in drivers) throw new Error(drivers.error);
  for (const [i, one] of drivers.drivers.entries()) {
    const expires = i === 0 ? now + EXPIRING_DAYS * DAY_MS : now + (CARD_YEARS * 365 - i) * DAY_MS;
    const made = await addIdent(one.driver.id, {
      kind: 'tacho_card',
      value: `PL${String(1_000_473 + i * 7).padStart(14, '0')}`,
      issuingState: 'PL',
      expiresOn: day(expires),
    });
    if (!made || 'error' in made) throw new Error(`the demo card: ${made?.error ?? 'no driver'}`);
  }
}
