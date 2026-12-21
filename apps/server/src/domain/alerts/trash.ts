// The trash kind of the alerts: an alert, with its firings pointed back on restore.
import { registerTrashKind } from '../trash/index.js';

registerTrashKind({
  kind: 'alert',
  table: 'alert',
  action: 'alerts.write',
  label: (row) => String(row.name),
  links: [{ table: 'alert_firing', column: 'alert_id' }],
});
