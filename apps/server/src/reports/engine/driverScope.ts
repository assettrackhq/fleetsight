import type { ReportSpec } from '../spec.js';

export type CurrentDriverSelection = Map<string, Set<string>>;
export type CurrentDriverScope = (
  spec: Pick<ReportSpec, 'driverIds' | 'driverGroupIds'>,
) => Promise<CurrentDriverSelection>;

/** Personal selectors can be exact attributes, never fleet widening or an inverse null match. */
export function validDriverFilter(
  field: string | undefined,
  value: unknown,
): field is 'driverId' | 'driverGroupId' | 'driverName' {
  return (
    (field === 'driverId' ||
      field === 'driverGroupId' ||
      (field === 'driverName' && typeof value === 'string')) &&
    (typeof value === 'string' ||
      (Array.isArray(value) && value.every((id) => typeof id === 'string')))
  );
}
