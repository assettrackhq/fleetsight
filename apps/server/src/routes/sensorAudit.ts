// The audit row every template follow writes, whether one unit or a whole group asked for it.

import type { Context } from 'hono';
import type { Followed } from '../domain/sensors/index.js';
import { audited, type Vars } from './kit.js';

export async function auditTemplateFollow(
  c: Context<Vars>,
  unitId: string,
  { left, to, removed }: Followed,
) {
  if (left === null && to === null) return;
  await audited(
    c,
    'sensors.write',
    unitId,
    to === null
      ? { op: 'template.leave', templateId: left }
      : { op: 'template.apply', templateId: to, left, removed },
  );
}
