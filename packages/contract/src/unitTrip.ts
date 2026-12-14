// A unit's trip detection: the settings it detects trips with, which of them are its own, and the
// patch that changes them. The ranges are in plain/trip.ts.
import { z } from 'zod';
import { TRIP_DETECTION, TRIP_RANGES, type TripNumber } from './plain/trip.js';
import { answer } from './primitives.js';

const ranged = (key: TripNumber) => {
  const { min, max, whole } = TRIP_RANGES[key];
  const number = z.number().min(min).max(max);
  return whole ? number.int() : number;
};

export const tripSettings = answer({
  detection: z
    .enum(TRIP_DETECTION)
    .describe('speed when the unit has no Ignition sensor, whatever it is set to.'),
  movingKmh: ranged('movingKmh').describe('Faster than this is moving.'),
  stillSeconds: ranged('stillSeconds').describe('Standing still this long ends the trip.'),
  minMovingSeconds: ranged('minMovingSeconds').describe('Moving this long opens a trip.'),
  shortestSeconds: ranged('shortestSeconds').describe('A shorter trip is no trip.'),
  leastKm: ranged('leastKm').describe('A trip covering less ground is no trip.'),
  idleShortestSeconds: ranged('idleShortestSeconds').describe('A shorter idle is no idle.'),
  gapMinutes: ranged('gapMinutes').describe('Two messages further apart end the trip between.'),
}).meta({ id: 'TripSettings' });
export type TripSettings = z.infer<typeof tripSettings>;

export const unitTrip = answer({
  settings: tripSettings,
  own: z
    .array(z.enum(Object.keys(tripSettings.shape) as [keyof TripSettings]))
    .describe('The settings the unit set itself; the rest are the install defaults.'),
  ignitionSensor: z.boolean().describe('The unit has an Ignition sensor, its own or its template.'),
}).meta({ id: 'UnitTrip' });
export type UnitTrip = z.infer<typeof unitTrip>;

/// Only the keys present are touched; a key set to null goes back to the install default.
export const tripPatch = z
  .object(
    Object.fromEntries(
      Object.entries(tripSettings.shape).map(([key, schema]) => [
        key,
        schema.nullable().optional(),
      ]),
    ) as {
      [K in keyof TripSettings]: z.ZodOptional<z.ZodNullable<(typeof tripSettings.shape)[K]>>;
    },
  )
  .meta({ id: 'TripPatch' });
export type TripPatch = z.infer<typeof tripPatch>;
