import { type AlertUnits, can, type Role } from '@routly/contract';
import { currentDriverScope, selectionMatches, temporalDrivers } from '../drivers/index.js';

export type AlertDriverUnits = Pick<AlertUnits, 'driverIds' | 'driverGroupIds'>;

export const hasAlertDriverScope = (units: AlertDriverUnits | undefined) =>
  (units?.driverIds?.length ?? 0) > 0 || (units?.driverGroupIds?.length ?? 0) > 0;
export const rowDriverIds = (row: { units?: AlertDriverUnits }) => row.units?.driverIds ?? [];
export const rowDriverGroups = (row: { units?: AlertDriverUnits }) =>
  row.units?.driverGroupIds ?? [];

export const driverScopeError = 'driver selection also needs drivers.read';
export const driverScopePermission = (role: Role) => can(role, 'drivers.read');

export function requireDriverPermission(body: unknown, role?: Role) {
  const units = (body as { units?: AlertDriverUnits } | undefined)?.units;
  if (hasAlertDriverScope(units) && (role === undefined || !driverScopePermission(role)))
    return { error: driverScopeError, forbidden: true };
  return null;
}

/// Membership is the current live roster; attribution is the strongest assignment at this record's
/// timestamp. Empty selections, unknown attribution, and left or erased drivers never mean every
/// unit. The caller has already resolved the supported event/sensor record to this unit and time.
export async function alertDriverMatches(
  units: AlertDriverUnits,
  unitId: string,
  at: Date,
): Promise<boolean> {
  if (!hasAlertDriverScope(units)) return true;
  const selection = await currentDriverScope(units);
  if (selection.size === 0) return false;
  const spans = await temporalDrivers(unitId, at.getTime(), at.getTime());
  return spans.some((span) => selectionMatches(span, selection));
}
