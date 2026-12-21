// The trash kinds of the zones: a zone with its group memberships and visits, and a zone group.
import { registerTrashKind } from '../trash/index.js';

registerTrashKind({
  kind: 'zone',
  table: 'zone',
  action: 'zones.write',
  label: (row) => String(row.name),
  /// A zone's visits carry its id as their partition key. The recompute keeps what lies before the
  /// install's retention, so the visits go and come back with the zone.
  children: [
    { table: 'zone_group_zone', column: 'zone_id' },
    { table: 'interval', column: 'partition_key' },
  ],
  restored: async (id) => {
    // Loaded here: the zones module imports this one, and a static import is a cycle.
    const { recomputeRestoredZone } = await import('./zones.js');
    await recomputeRestoredZone(id);
  },
});

registerTrashKind({
  kind: 'zone_group',
  table: 'zone_group',
  action: 'zones.write',
  label: (row) => String(row.name),
  children: [{ table: 'zone_group_zone', column: 'group_id' }],
});
