import type { ReportTemplate, Role } from '@routly/contract';
import { can } from '@routly/contract';
import { DRIVER_SELECTION } from '../../reports/spec.js';
import { currentDriverScope } from '../drivers/index.js';

export type DriverFailure = { error: string; forbidden?: true };
type Leaf = { field: string; op: string; value: unknown };
const PERSONAL = new Set(['driverId', 'driverName', 'driverGroupId', 'driverGroup']);

function leaves(filters: NonNullable<ReportTemplate['filter']>): Leaf[] {
  return filters.flatMap((one) =>
    'field' in one ? [one] : leaves('all' in one ? one.all : one.any),
  );
}

/** Explicit selectors stay a union. Leaf filters remain the question's existing boolean tree. */
export function hasDriverScope(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const spec = value as ReportTemplate;
  return Boolean(
    spec.driverIds?.length ||
      spec.driverGroupIds?.length ||
      leaves(spec.filter ?? []).some((leaf) => PERSONAL.has(leaf.field)),
  );
}

export async function expandStoredDriverSpec(
  template: ReportTemplate,
  role: Role | undefined,
): Promise<{ template: ReportTemplate } | DriverFailure> {
  if (!hasDriverScope(template)) return { template };
  if (role === undefined || !can(role, 'drivers.read'))
    return { error: 'Driver selection needs drivers.read.', forbidden: true };
  const selection =
    (template.driverIds?.length ?? 0) + (template.driverGroupIds?.length ?? 0) > 0
      ? await currentDriverScope({
          driverIds: template.driverIds,
          driverGroupIds: template.driverGroupIds,
        })
      : undefined;
  const result = { ...template } as ReportTemplate;
  if (selection) Object.defineProperty(result, DRIVER_SELECTION, { value: selection });
  return { template: result };
}
