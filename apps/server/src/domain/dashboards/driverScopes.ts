import type { ReportTemplate, Role } from '@routly/contract';
import { can } from '@routly/contract';
import { FLEET_CATALOG } from '../../reports/fleet/catalog.js';
import { DRIVER_SELECTION } from '../../reports/spec.js';
import { currentDriverScope } from '../drivers/index.js';

export type DriverFailure = { error: string; forbidden?: true };
type Leaf = { field: string; op: string; value: unknown };
const PERSONAL = new Set(['driverId', 'driverName', 'driverGroupId', 'driverGroup']);

function leaves(filters: NonNullable<ReportTemplate['filter']>): Leaf[] {
  return filters.flatMap((one) => {
    return [
      ...('field' in one ? [one] : []),
      ...('all' in one ? leaves(one.all) : []),
      ...('any' in one ? leaves(one.any) : []),
    ];
  });
}

/** Personal fields anywhere in a question need the same caller gate as its explicit selectors. */
export function hasDriverScope(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const spec = value as ReportTemplate;
  const metrics = spec.metrics ?? [];
  const fields = [
    ...(spec.groupBy ?? []).map((one) =>
      typeof one === 'string' ? (FLEET_CATALOG.dimensions[one] ?? one) : one.field,
    ),
    ...metrics.map((one) => one.field),
    ...(spec.columns ?? []),
    ...(spec.sort ?? []).map((one) => one.by),
    ...leaves(spec.filter ?? []).map((one) => one.field),
    ...metrics.flatMap((one) => leaves(one.where ?? []).map((leaf) => leaf.field)),
  ];
  return Boolean(
    spec.driverIds?.length ||
      spec.driverGroupIds?.length ||
      fields.some((field) => PERSONAL.has(field)),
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
