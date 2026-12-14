// The mapping is checked field by field against a literal, so a renamed field cannot pass silently.
// The batch test pins the ordering, because an out-of-order batch corrupts every interval downstream.

import type { IngestPosition } from '@fleetsight-core/contract';
import { describe, expect, it } from 'vitest';
import { toMessage, toVehicleMessages } from './message.js';

const BASE: Omit<IngestPosition, 'ident' | 'timestamp'> = {
  receivedAt: '2026-05-04T10:00:05.000Z',
  'position.latitude': 40,
  'position.longitude': -74,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  params: { 'position.valid': true, 'engine.ignition.status': false },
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
    'engine.ignition.status': true,
    'vehicle.mileage': 1234.5,
    'gsm.signal.level': -71,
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
      ignition: true,
      movement: null,
      gsmSignal: -71,
      batteryVoltage: null,
      externalVoltage: null,
      fuelLevel: null,
      mileage: 1234.5,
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

  /// `?? null` and `|| null` read the same until a channel reports a true zero: no satellites in
  /// view, a radio at the floor. This pins the operator, not the field list.
  it('keeps a zero reading as zero, because a quiet channel is not a missing one', () => {
    const quiet: IngestPosition = {
      ...SPARSE,
      'position.satellites': 0,
      params: { ...SPARSE.params, 'gsm.signal.level': 0 },
    };
    const message = toMessage(quiet, 'veh-2');

    expect(message.satellites).toBe(0);
    expect(message.gsmSignal).toBe(0);
  });

  /// The telemetry row stores an unsaid odometer as 0 and an unsaid ignition as off, so a recompute
  /// cannot tell them from a real zero. The live feed reads them the same way, or a recompute of the
  /// same fixes would open and measure trips differently.
  it('reads ignition and odometer as the stored row gives them back', () => {
    const zero: IngestPosition = {
      ...SPARSE,
      params: { 'position.valid': true, 'vehicle.mileage': 0 },
    };
    const message = toMessage(zero, 'veh-2');

    expect(message.ignition).toBe(false);
    expect(message.mileage).toBeNull();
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
