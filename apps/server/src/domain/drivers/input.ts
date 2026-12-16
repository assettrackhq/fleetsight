// Reading what a person typed into a driver's form: a refusal carries the sentence the 400 answers with.
import { dayOf } from '../../reports/day.js';

export type Refusal = { error: string };

export const refused = (value: unknown): value is Refusal =>
  typeof value === 'object' && value !== null && 'error' in value;

/// A calendar day as `YYYY-MM-DD`; '' and null both mean none.
export function dayField(raw: unknown, what: string): string | null | Refusal {
  if (raw === null || raw === undefined || raw === '') return null;
  return dayOf(raw)?.day ?? { error: `${what} must be YYYY-MM-DD` };
}

export function instantField(raw: unknown, what: string): Date | Refusal {
  const at = typeof raw === 'string' ? new Date(raw) : null;
  return at && !Number.isNaN(at.getTime()) ? at : { error: `${what} must be an ISO 8601 time` };
}
