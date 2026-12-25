// An urgent-only JT/T 808 0x8300 display message, resolved against the live roster and assignment
// snapshot. A gateway acceptance says the terminal transport accepted the text, not that a person read it.
import type { DriverMessageResponse, DriverMessageResult } from '@routly/contract';
import { and, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { driver, driverAssignment, vehicle } from '../../db/schema.js';
import { askCamera, isRefusal } from '../media/index.js';
import { driversAt } from './assignments.js';
import { currentDriverScope, type DriverScope } from './scopes.js';

/// JT/T 808's ten-bit body length is 1023 bytes. 0x8300 spends one byte each on flags and kind.
export const JT808_TEXT_BYTES = 1021;

type Person = NonNullable<DriverMessageResult['driver']>;
type Assignment = NonNullable<DriverMessageResult['current']>;

const noTarget = (
  driverId: string,
  outcome: DriverMessageResult['outcome'],
  person: Person | null = null,
): DriverMessageResult => ({ driverId, driver: person, current: null, outcome, error: null });

async function deliver(
  person: Person,
  current: Assignment | null,
  text: string,
): Promise<DriverMessageResult> {
  const base = { driverId: person.id, driver: person, current };
  if (!current) return { ...base, outcome: 'no_assignment', error: null };
  if (current.protocol !== 'jt808') return { ...base, outcome: 'unsupported', error: null };
  try {
    const answer = await askCamera(current.ident, '/message', {
      text,
      urgent: true,
      display: false,
      speak: false,
    });
    if (isRefusal(answer)) return { ...base, outcome: 'send_failed', error: answer.error };
    return { ...base, outcome: 'accepted', error: null };
  } catch {
    return { ...base, outcome: 'send_failed', error: 'the gateway stopped answering' };
  }
}

/** Direct and group selections are a current-membership union, deduplicated by driver id. */
export async function messageDrivers(
  scope: DriverScope,
  input: unknown,
): Promise<DriverMessageResponse | { error: string }> {
  const text = typeof input === 'string' ? input : '';
  if (!text) return { error: 'text is required' };
  const payloadBytes = Buffer.byteLength(text, 'utf8');
  if (payloadBytes > JT808_TEXT_BYTES)
    return { error: `text is at most ${JT808_TEXT_BYTES} UTF-8 bytes` };

  const directIds = [...new Set(scope.driverIds ?? [])];
  const requested = directIds.length
    ? await db
        .select({
          id: driver.id,
          name: driver.name,
          employeeNumber: driver.employeeNumber,
          status: driver.status,
          erasedAt: driver.erasedAt,
        })
        .from(driver)
        .where(inArray(driver.id, directIds))
    : [];
  const found = new Map(requested.map((row) => [row.id, row]));
  const selected = await currentDriverScope(scope);
  const ids = [...selected.keys()];
  const live = ids.length
    ? await db
        .select({ id: driver.id, name: driver.name, employeeNumber: driver.employeeNumber })
        .from(driver)
        .where(inArray(driver.id, ids))
    : [];
  const people = new Map<string, Person>(live.map((row) => [row.id, row]));
  const now = new Date();
  const candidates = await db
    .selectDistinct({
      vehicleId: vehicle.id,
      vehicleName: vehicle.name,
      plate: vehicle.plate,
      ident: vehicle.ident,
      protocol: vehicle.protocol,
    })
    .from(vehicle)
    .innerJoin(driverAssignment, eq(driverAssignment.vehicleId, vehicle.id))
    .where(
      and(
        lte(driverAssignment.beganAt, now),
        or(isNull(driverAssignment.endedAt), gt(driverAssignment.endedAt, now)),
      ),
    );
  const current = new Map<string, Assignment>();
  await Promise.all(
    candidates.map(async (unit) => {
      const assigned = (await driversAt(unit.vehicleId, [now])).get(now.toISOString());
      if (assigned && selected.has(assigned.id) && !current.has(assigned.id))
        current.set(assigned.id, unit);
    }),
  );

  const ordered = [
    ...directIds,
    ...ids.filter((id) => !directIds.includes(id)).sort((a, b) => a.localeCompare(b)),
  ];
  const results = await Promise.all(
    ordered.map(async (id) => {
      const original = found.get(id);
      const person = people.get(id);
      if (!person) {
        if (!original) return noTarget(id, 'unknown');
        const snapshot = {
          id: original.id,
          name: original.name,
          employeeNumber: original.employeeNumber,
        };
        return noTarget(id, original.erasedAt ? 'erased' : 'left', snapshot);
      }
      return deliver(person, current.get(id) ?? null, text);
    }),
  );
  return { payloadBytes, results };
}
