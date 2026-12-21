// The trash kinds of the drivers: a manual assignment.
import { registerTrashKind } from '../trash/index.js';

registerTrashKind({
  kind: 'driver_assignment',
  table: 'driver_assignment',
  action: 'drivers.write',
  label: (row) => `${String(row.driver_id)} from ${String(row.began_at)}`,
});
