// The gateway and the engine call a position by different names, and this is the only translation.
// One field set here, once, so nothing downstream has to know which side a value came from.

import type { IngestPosition } from '@routly/contract';
import {
  type IntervalEngine,
  type NormalizedMessage,
  rowsToMessages,
  type TelemetryRow,
} from 'fleet-telematics-engine';
import { placeable, placeableAt } from '../../domain/core/index.js';

/**
 * The batch shape the engine's runner takes.
 *
 * The engine keeps the interface behind its entry point but exports the class that consumes it,
 * so the type is read off `process`. Restating the shape here would let it drift in silence.
 */
export type VehicleMessages = Parameters<IntervalEngine['process']>[0][number];

/// A calculator's interval opening or closing, as `process` answers it, read off it the same way.
export type Transition = Awaited<ReturnType<IntervalEngine['process']>>['transitions'][number];

/**
 * One gateway position as the engine reads it. `vehicleId` is what the engine calls a device.
 */
export function toMessage(position: IngestPosition, vehicleId: string): NormalizedMessage {
  return {
    deviceId: vehicleId,
    ident: position.ident,
    timestamp: new Date(position.timestamp),
    serverTimestamp: new Date(position.receivedAt),
    lat: position['position.latitude'],
    lon: position['position.longitude'],
    altitude: position['position.altitude'],
    speed: position['position.speed'],
    course: position['position.direction'],
    satellites: position['position.satellites'] ?? null,
    hdop: null,
    // The engine skips what it is told has no fix; a position without one still counts here.
    positionValid: placeable(position),
    // The unit's Ignition and Mileage sensors say these, which `engineInputs` puts here on the live
    // feed and in a recompute alike.
    ignition: false,
    movement: null,
    gsmSignal: null,
    batteryVoltage: null,
    externalVoltage: null,
    fuelLevel: null,
    mileage: null,
    rawData: { alarms: position.alarms ?? [] },
  };
}

/**
 * A message in the heard thread: one without a place keeps none of where it was and is never
 * placeable; one with a place is unchanged.
 */
export function heardMessage(message: NormalizedMessage, hasPlace: boolean): NormalizedMessage {
  return hasPlace
    ? message
    : { ...message, lat: null, lon: null, speed: null, positionValid: false };
}

/// Stored rows as heard messages, a row without a place losing its coordinates and speed.
export function heardRows(rows: TelemetryRow[]): NormalizedMessage[] {
  return rowsToMessages(rows).map((message, i) => {
    const row = rows[i];
    return heardMessage(message, row ? placeableAt(row.lat, row.lon, row.speed) : false);
  });
}

/**
 * A gateway batch as the engine takes it: grouped per vehicle, each group ascending by time.
 * Positions whose ident is not in `vehicleIdByIdent` are dropped. Each unit is its own tenant: the
 * engine asks for geofences by tenant, and the zones that apply differ from unit to unit.
 */
export function toVehicleMessages(
  positions: IngestPosition[],
  vehicleIdByIdent: Map<string, string>,
): VehicleMessages[] {
  const byVehicle = new Map<string, NormalizedMessage[]>();

  for (const position of positions) {
    const vehicleId = vehicleIdByIdent.get(position.ident);
    if (vehicleId === undefined) continue;

    const message = toMessage(position, vehicleId);
    const group = byVehicle.get(vehicleId);
    if (group === undefined) byVehicle.set(vehicleId, [message]);
    else group.push(message);
  }

  return [...byVehicle].map(([vehicleId, messages]) => ({
    vehicleId,
    organizationId: vehicleId,
    /// Every calculator is a state machine stepped in order, so a batch out of order walks one
    /// backwards and opens intervals that never close. Sorting a fresh array, never the caller's.
    messages: messages.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime()),
  }));
}
