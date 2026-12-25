import type { z } from 'zod';

/// The selectors apply only to the supported unit event/sensor alert triggers.
export function refineDriverScope(
  body: {
    trigger: { kind: string };
    units?: { driverIds?: string[]; driverGroupIds?: string[] };
  },
  context: z.RefinementCtx,
): void {
  const scoped =
    (body.units?.driverIds?.length ?? 0) > 0 || (body.units?.driverGroupIds?.length ?? 0) > 0;
  if (scoped && body.trigger.kind !== 'speed' && body.trigger.kind !== 'sensor') {
    context.addIssue({
      code: 'custom',
      path: ['units'],
      message: 'Driver selection is supported only for speed and sensor alerts.',
    });
  }
}
