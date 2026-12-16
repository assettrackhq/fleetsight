// What a unit's trip detection settings may be. No zod in here: the console's settings rows read
// the ranges before it has parsed anything.
import { DAY_S, MINUTES_PER_DAY } from './units.js';

/// Ignition and speed together, or speed alone. A unit without an Ignition sensor detects by speed
/// whatever it is set to.
export const TRIP_DETECTION = ['ignition', 'speed'] as const;
export type TripDetection = (typeof TRIP_DETECTION)[number];

/// The inclusive range of each number a unit may set, and whether it is a whole number; the server
/// refuses a value outside it. The seconds reach a day and are whole because the engine counts in
/// whole seconds, the gap reaches a day in minutes, and the floors keep a setting meaningful: a
/// moving speed of 0 is a parked unit's drift, a gap of 0 ends every trip at its next message.
export const TRIP_RANGES = {
  movingKmh: { min: 1, max: 50, whole: false },
  stillSeconds: { min: 0, max: DAY_S, whole: true },
  minMovingSeconds: { min: 0, max: DAY_S, whole: true },
  shortestSeconds: { min: 0, max: DAY_S, whole: true },
  leastKm: { min: 0, max: 100, whole: false },
  idleShortestSeconds: { min: 0, max: DAY_S, whole: true },
  gapMinutes: { min: 1, max: MINUTES_PER_DAY, whole: true },
} as const;
export type TripNumber = keyof typeof TRIP_RANGES;
