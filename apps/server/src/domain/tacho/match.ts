// Whose a file is, from what it says: a VIN names a vehicle, a card number names a driver. A file
// that names nobody, or several, waits in the queue for a person.
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { driver, driverAssignment, driverIdent, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { atomically, lockKey } from '../core/index.js';
import type { Session } from './read.js';

/// ISO 3779: seventeen characters, no I, O or Q. An anonymised file writes asterisks and names no one.
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;

export async function vehicleByVin(vin: string | null): Promise<string | null> {
  if (!vin || !VIN.test(vin)) return null;
  const rows = await db
    .select({ id: vehicle.id })
    .from(vehicle)
    .where(eq(vehicle.vin, vin))
    .limit(2);
  return rows.length === 1 ? (rows[0]?.id ?? null) : null;
}

/// The driver holding this card: a current ident first, then an ended one, since a file read a
/// year late still belongs to whoever held the card then. Two drivers on one card name no one.
export async function driverByCard(
  nation: string | null,
  number: string | null,
): Promise<string | null> {
  if (!nation || !number) return null;
  const rows = await db
    .select({ id: driverIdent.driverId, current: isNull(driverIdent.validTo) })
    .from(driverIdent)
    .innerJoin(driver, eq(driver.id, driverIdent.driverId))
    .where(
      and(
        eq(driverIdent.kind, 'tacho_card'),
        eq(driverIdent.value, number),
        eq(driverIdent.issuingState, nation),
        isNull(driver.erasedAt),
      ),
    );
  const current = new Set(rows.filter((r) => r.current).map((r) => r.id));
  const any = new Set(rows.map((r) => r.id));
  const pick = current.size > 0 ? current : any;
  return pick.size === 1 ? ([...pick][0] ?? null) : null;
}

/**
 * The VU's driver-slot sessions as assignments of source `tacho`. A session already written is
 * found by its driver, vehicle and insertion; one written while the card was still in gets its
 * withdrawal from the later file. A card nobody holds yet is skipped.
 */
export async function recordSessions(vehicleId: string, sessions: Session[]): Promise<number> {
  if (sessions.length === 0) return 0;
  return atomically(async () => {
    await lockKey(`tacho-sessions:${vehicleId}`);
    let written = 0;
    for (const s of sessions) {
      const driverId = await driverByCard(s.nation, s.number);
      if (!driverId) continue;
      const same = and(
        eq(driverAssignment.driverId, driverId),
        eq(driverAssignment.vehicleId, vehicleId),
        eq(driverAssignment.beganAt, s.began),
        eq(driverAssignment.source, 'tacho'),
      );
      const [found] = await db
        .select({ id: driverAssignment.id, endedAt: driverAssignment.endedAt })
        .from(driverAssignment)
        .where(same);
      if (!found) {
        await db.insert(driverAssignment).values({
          id: newId(),
          driverId,
          vehicleId,
          beganAt: s.began,
          endedAt: s.ended,
          source: 'tacho',
          createdBy: null,
        });
        written++;
      } else if (!found.endedAt && s.ended) {
        await db
          .update(driverAssignment)
          .set({ endedAt: s.ended })
          .where(eq(driverAssignment.id, found.id));
        written++;
      }
    }
    return written;
  });
}
