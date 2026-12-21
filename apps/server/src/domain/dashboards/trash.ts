// The trash kinds of the dashboards: a screen with its shares, and a saved report.
import { registerTrashKind } from '../trash/index.js';

registerTrashKind({
  kind: 'dashboard',
  table: 'dashboard',
  action: 'report.save',
  label: (row) => String(row.name),
  children: [{ table: 'dashboard_share', column: 'dashboard_id' }],
});

registerTrashKind({
  kind: 'saved_report',
  table: 'saved_report',
  action: 'report.save',
  label: (row) => String(row.name),
});
