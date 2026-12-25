import type { TimeRefusal } from '@routly/contract';

export type Refusal = TimeRefusal & { status: number };
export const bad = (field: NonNullable<TimeRefusal['field']>, error: string): Refusal => ({
  field,
  error,
  status: 400,
});
