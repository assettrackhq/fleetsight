// The trash kinds of the fleet: a unit and its group, with what hangs on them and what points at them.
import { identLane, requestReplay, unitLane } from '../../adapters/engine/index.js';
import { failed } from '../../infra/log.js';
import { registerTrashKind } from '../trash/index.js';

registerTrashKind({
  kind: 'vehicle',
  table: 'vehicle',
  action: 'settings.write',
  label: (row) => String(row.name || row.ident),
  /// `interval` is not here: the recompute after a restore rebuilds it.
  children: [
    { table: 'unit_group_member', column: 'unit_id' },
    { table: 'sensor', column: 'vehicle_id' },
    { table: 'trip_note', column: 'vehicle_id' },
    { table: 'trip_comment', column: 'vehicle_id' },
    { table: 'device_log', column: 'vehicle_id' },
    { table: 'driver_assignment', column: 'vehicle_id' },
    { table: 'tacho_unit', column: 'vehicle_id' },
    { table: 'tacho_lock', column: 'vehicle_id' },
    { table: 'unit_command', column: 'vehicle_id' },
    { table: 'recording', column: 'vehicle_id' },
    { table: 'sd_request', column: 'vehicle_id' },
  ],
  links: [
    { table: 'event', column: 'vehicle_id' },
    { table: 'media', column: 'vehicle_id' },
    { table: 'alert_firing', column: 'vehicle_id' },
    { table: 'tacho_file', column: 'vehicle_id' },
  ],
  lanes: (id, rows) => {
    const ident = rows.vehicle?.[0]?.ident;
    return typeof ident === 'string' ? [unitLane(id), identLane(ident)] : [unitLane(id)];
  },
  /// Inside the restore's lanes, which hold the unit's own and its ident's.
  restored: async (id) => {
    await requestReplay(id, new Date(0)).catch((err: unknown) =>
      failed('recompute of a unit not asked for', err, { vehicleId: id }),
    );
  },
});

registerTrashKind({
  kind: 'unit_group',
  table: 'unit_group',
  action: 'settings.write',
  label: (row) => String(row.name),
  children: [{ table: 'unit_group_member', column: 'group_id' }],
});
