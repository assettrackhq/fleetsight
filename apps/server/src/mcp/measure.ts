// What the MCP unit boundary shares: reading the owner's units once and naming them in an answer.
import {
  type MeasuredShape,
  type Measurement,
  measurementUnits,
  PLAIN_MEASUREMENT,
} from '@routly/contract';
import { personMeasurement } from '../domain/people/index.js';
import { FLEET_CATALOG } from '../reports/fleet/catalog.js';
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

const SUFFIX: Record<MeasuredShape, string> = { km: 'Km', kmh: 'Kmh', celsius: 'C' };
/// A metric key without the unit it ends in, which is no longer what its cells are in.
export const stripUnit = (key: string, shape: MeasuredShape): string => {
  const suffix = SUFFIX[shape];
  return key.length > suffix.length && key.endsWith(suffix) ? key.slice(0, -suffix.length) : key;
};

/// The shape of a source's field when its figures change with the reader's units. Only these
/// units carry a measured shape; seconds, bytes and hours pass through unconverted.
export function fieldShape(source: string, field: unknown): MeasuredShape | undefined {
  const fields = FLEET_CATALOG.sources[source as keyof typeof FLEET_CATALOG.sources]?.fields;
  const unit = typeof field === 'string' ? fields?.[field]?.unit : undefined;
  if (unit === 'kmh') return 'kmh';
  if (unit === 'km') return 'km';
  if (unit === 'celsius') return 'celsius';
  return undefined;
}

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
