// The mapping is checked field by field against a literal, so a renamed field cannot pass silently.
// The batch test pins the ordering, because an out-of-order batch corrupts every interval downstream.

import type { IngestPosition } from '@fleetsight/contract';
import { describe, expect, it } from 'vitest';
import { toMessage, toVehicleMessages } from './message.js';

const BASE: Omit<IngestPosition, 'ident' | 'timestamp'> = {
  receivedAt: '2026-05-04T10:00:05.000Z',
  'position.latitude': 40,
  'position.longitude': -74,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  params: { 'position.valid': true, 'teltonika.239': 0 },
};

const FULL: IngestPosition = {
  ident: 'device-1',
  timestamp: '2026-05-04T10:00:00.000Z',
  receivedAt: '2026-05-04T10:00:07.000Z',
  'position.latitude': 40.123,
  'position.longitude': -74.456,
  'position.speed': 42.5,
  'position.direction': 180,
  'position.altitude': 12.5,
  'position.satellites': 9,
  params: {
    'position.valid': true,
    'teltonika.239': 1,
    'teltonika.16': 1234500,
    'teltonika.21': 4,
  },
  alarms: ['overspeed'],
};

const SPARSE: IngestPosition = {
  ...BASE,
  ident: 'device-2',
  timestamp: '2026-05-04T10:00:01.000Z',
};

const EARLIER: IngestPosition = {
  ...BASE,
  ident: 'device-1',
  timestamp: '2026-05-04T09:59:58.000Z',
};

const UNKNOWN: IngestPosition = {
  ...BASE,
  ident: 'device-3',
  timestamp: '2026-05-04T10:00:02.000Z',
};

const LATER: IngestPosition = {
  ...BASE,
  ident: 'device-2',
  timestamp: '2026-05-04T10:00:03.000Z',
};

const FIXTURE: IngestPosition[] = [FULL, SPARSE, EARLIER, UNKNOWN, LATER];

const VEHICLE_ID_BY_IDENT = new Map([
  ['device-1', 'veh-1'],
  ['device-2', 'veh-2'],
]);

describe('toMessage', () => {
  it('fills every field of the engine message from one position', () => {
    expect(toMessage(FULL, 'veh-1')).toEqual({
      deviceId: 'veh-1',
      ident: 'device-1',
      timestamp: new Date('2026-05-04T10:00:00.000Z'),
      serverTimestamp: new Date('2026-05-04T10:00:07.000Z'),
      lat: 40.123,
      lon: -74.456,
      altitude: 12.5,
      speed: 42.5,
      course: 180,
      satellites: 9,
      hdop: null,
      positionValid: true,
      ignition: false,
      movement: null,
      gsmSignal: null,
      batteryVoltage: null,
      externalVoltage: null,
      fuelLevel: null,
      mileage: null,
      rawData: { alarms: ['overspeed'] },
    });
  });

  it('reads the channels this gateway does not send as null', () => {
    const message = toMessage(SPARSE, 'veh-2');

    expect(message.satellites).toBeNull();
    expect(message.gsmSignal).toBeNull();
    expect(message.mileage).toBeNull();
    expect(message.rawData).toEqual({ alarms: [] });
  });

  /// The unit's sensors say what a parameter means, so the message leaves them to `engineInputs`.
  it('reads no ignition, odometer or signal off the parameters', () => {
    const message = toMessage(FULL, 'veh-1');

    expect(message.ignition).toBe(false);
    expect(message.mileage).toBeNull();
    expect(message.gsmSignal).toBeNull();
  });
});

describe('toVehicleMessages', () => {
  it('groups an interleaved, out-of-order batch per vehicle and sorts each group by time', () => {
    const result = toVehicleMessages(FIXTURE, VEHICLE_ID_BY_IDENT);

    expect(result).toHaveLength(2);
    expect(result.map((group) => group.vehicleId).sort()).toEqual(['veh-1', 'veh-2']);
    expect(result.map((group) => group.organizationId)).toEqual(
      result.map((group) => group.vehicleId),
    );

    const veh1 = result.find((group) => group.vehicleId === 'veh-1');
    const veh2 = result.find((group) => group.vehicleId === 'veh-2');

    expect(veh1?.messages.map((message) => message.timestamp.toISOString())).toEqual([
      '2026-05-04T09:59:58.000Z',
      '2026-05-04T10:00:00.000Z',
    ]);
    expect(veh2?.messages.map((message) => message.timestamp.toISOString())).toEqual([
      '2026-05-04T10:00:01.000Z',
      '2026-05-04T10:00:03.000Z',
    ]);
  });

  it('drops positions whose ident has no vehicle, producing no group for it', () => {
    expect(toVehicleMessages([UNKNOWN], VEHICLE_ID_BY_IDENT)).toEqual([]);
  });
});
