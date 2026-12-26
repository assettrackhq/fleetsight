// An urgent-only JT/T 808 0x8300 display message, resolved against the live roster and assignment
// snapshot. A gateway acceptance says the terminal transport accepted the text, not that a person read it.
import type { DriverMessageResponse, DriverMessageResult } from '@routly/contract';
import { and, asc, desc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { driver, driverAssignment, vehicle } from '../../db/schema.js';
import type { Sender } from '../commands/index.js';
import { sourceRank } from './assignments.js';
import { currentDriverScope, type DriverScope } from './scopes.js';

/// JT/T 808's ten-bit body length is 1023 bytes. 0x8300 spends one byte each on flags and kind.
export const JT808_TEXT_BYTES = 1021;

type Person = NonNullable<DriverMessageResult['driver']>;
type Assignment = NonNullable<DriverMessageResult['current']>;

const noTarget = (
  driverId: string,
  outcome: DriverMessageResult['outcome'],
  person: Person | null = null,
): DriverMessageResult => ({
  driverId,
  driver: person,
  current: null,
  outcome,
  error: null,
  delivery: null,
});

async function deliver(
  person: Person,
  current: Assignment | null,
  text: string,
  by: Sender,
): Promise<DriverMessageResult> {
  const base = { driverId: person.id, driver: person, current };
  if (!current) return { ...base, outcome: 'no_assignment', error: null, delivery: null };
  if (current.protocol !== 'jt808')
    return { ...base, outcome: 'unsupported', error: null, delivery: null };
  // Driver helpers are also dashboard dependencies: only a real JT808 dispatch may pull in the
  // media/share dashboard graph, or its dashboard imports see a partly initialized report engine.
  const { enqueueCommand } = await import('../commands/index.js');
  const command = await enqueueCommand(
    current.vehicleId,
    { name: 'device.message', properties: { text, driverId: person.id } },
    by,
  );
  if (!command || command.state === 'cancelled')
    return { ...base, outcome: 'send_failed', error: null, delivery: null };
  return {
    ...base,
    outcome: command.state === 'failed' ? 'send_failed' : 'accepted',
    // The registry's gateway refusal is verbatim; no transport boolean becomes a human receipt.
    error: command.error,
    delivery: {
      commandId: command.id,
      state: command.state,
      evidence: command.state === 'answered' ? 'terminal_response' : 'command_registry',
      driverAction: 'not_reported',
    },
  };
}

/** Direct and group selections are a current-membership union, deduplicated by driver id. */
export async function messageDrivers(
  scope: DriverScope,
  input: unknown,
  by: Sender,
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
  const candidates = ids.length
    ? await db
        .select({
          driverId: driverAssignment.driverId,
          vehicleId: vehicle.id,
          vehicleName: vehicle.name,
          plate: vehicle.plate,
          ident: vehicle.ident,
          protocol: vehicle.protocol,
        })
        .from(driverAssignment)
        .innerJoin(vehicle, eq(vehicle.id, driverAssignment.vehicleId))
        .where(
          and(
            inArray(driverAssignment.driverId, ids),
            lte(driverAssignment.beganAt, now),
            or(isNull(driverAssignment.endedAt), gt(driverAssignment.endedAt, now)),
          ),
        )
        .orderBy(
          asc(driverAssignment.driverId),
          sourceRank,
          desc(driverAssignment.beganAt),
          asc(driverAssignment.id),
        )
    : [];
  const current = new Map<string, Assignment>();
  // One global order decides each driver's single target; no every-vehicle reads or arrival races.
  for (const { driverId, ...unit } of candidates)
    if (!current.has(driverId)) current.set(driverId, unit);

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
      return deliver(person, current.get(id) ?? null, text, by);
    }),
  );
  return { payloadBytes, results };
}
