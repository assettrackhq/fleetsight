// The trash kinds of the sensors: a unit's own sensor, an organisation's template with its entries,
// and one entry of a template.
import { eq } from 'drizzle-orm';
import { requestReplay, serially, unitLane } from '../../adapters/engine/index.js';
import { db } from '../../db/client.js';
import { vehicle } from '../../db/schema.js';
import { failed } from '../../infra/log.js';
import { registerTrashKind } from '../trash/index.js';

/// A restored sensor changes what its unit reads, so the unit is asked to recompute.
const replayUnit = (vehicleId: string) =>
  serially(unitLane(vehicleId), () => requestReplay(vehicleId, new Date(0))).catch((err: unknown) =>
    failed('recompute of a unit not asked for', err, { vehicleId }),
  );

registerTrashKind({
  kind: 'sensor',
  table: 'sensor',
  action: 'sensors.write',
  label: (row) => String(row.name),
  restored: async (_id, rows) => {
    const unit = rows.sensor?.[0]?.vehicle_id;
    if (typeof unit === 'string') await replayUnit(unit);
  },
});

registerTrashKind({
  kind: 'sensor_template',
  table: 'sensor_template',
  action: 'sensors.write',
  label: (row) => String(row.name),
  children: [{ table: 'sensor_template_entry', column: 'template_id' }],
});

registerTrashKind({
  kind: 'sensor_template_entry',
  table: 'sensor_template_entry',
  action: 'sensors.write',
  label: (row) => String(row.name),
  restored: async (_id, rows) => {
    const templateId = rows.sensor_template_entry?.[0]?.template_id;
    if (typeof templateId !== 'string') return;
    const units = await db
      .select({ id: vehicle.id })
      .from(vehicle)
      .where(eq(vehicle.sensorTemplateId, templateId));
    for (const unit of units) await replayUnit(unit.id);
  },
});
