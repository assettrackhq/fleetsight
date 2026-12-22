// What the MCP unit boundary shares: reading the owner's units once and naming them in an answer.
import { type Measurement, measurementUnits, PLAIN_MEASUREMENT } from '@routly/contract';
import { personMeasurement } from '../domain/people/index.js';
import type { Caller } from './caller.js';

export type Quantity = keyof Measurement;
export type Seen = Set<Quantity>;

/// Read the owner's units once for this call. A key with no owner reads the plain metric set.
export const measurementFor = async (caller: Caller): Promise<Measurement> =>
  caller.key?.ownerUserId ? await personMeasurement(caller.key.ownerUserId) : PLAIN_MEASUREMENT;

export const note = (seen: Seen, quantity: Quantity) => {
  seen.add(quantity);
};

export const unitSummary = (seen: Seen, measurement: Measurement): Record<string, string> => {
  const all = measurementUnits(measurement);
  return Object.fromEntries(
    (['speed', 'distance', 'volume', 'temperature'] as const)
      .filter((quantity) => seen.has(quantity))
      .map((quantity) => [quantity, all[quantity]]),
  );
};

export const stripKmh = (key: string) => (key.endsWith('Kmh') ? key.slice(0, -3) : key);
export const stripKm = (key: string) => (key.endsWith('Km') ? key.slice(0, -2) : key);

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/// A report filter value the engine reads as a number: a finite number, or a non-empty numeric
/// string. The flag says which one it was, so a converted string stays a string.
export function filterNumber(value: unknown): { value: number; string: boolean } | null {
  if (typeof value === 'number' && Number.isFinite(value)) return { value, string: false };
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return { value: Number(value), string: true };
  }
  return null;
}
