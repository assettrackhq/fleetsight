// Reading what a person typed into a driver's form: a refusal carries the sentence the 400 answers with.
import { isoDate } from '@fleetsight/contract';
import { dayOf } from '../../reports/day.js';

export type Refusal = { error: string };

export const refused = (value: unknown): value is Refusal =>
  typeof value === 'object' && value !== null && 'error' in value;

/// A calendar day as `YYYY-MM-DD`; '' and null both mean none.
export function dayField(raw: unknown, what: string): string | null | Refusal {
  if (raw === null || raw === undefined || raw === '') return null;
  return dayOf(raw)?.day ?? { error: `${what} must be YYYY-MM-DD` };
}

/// The contract's own time: `new Date` would roll 2026-02-30 into March and read a zone-less time
/// in the server's zone.
export function instantField(raw: unknown, what: string): Date | Refusal {
  const read = isoDate.safeParse(raw);
  return read.success ? new Date(read.data) : { error: `${what} must be an ISO 8601 time` };
}
