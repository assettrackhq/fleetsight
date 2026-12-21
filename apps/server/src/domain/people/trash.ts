// A person kept whole until they are restored: their saved layouts come back with them, and the
// rows that merely pointed at them are linked again. The keys they owned stay revoked.
import { registerTrashKind } from '../trash/index.js';

registerTrashKind({
  kind: 'person',
  table: 'user',
  action: 'users.write',
  label: (row) => String(row.name || row.email),
  children: [{ table: 'layout', column: 'user_id' }],
  links: [
    { table: 'invite', column: 'created_by' },
    { table: 'api_key', column: 'owner_user_id' },
    { table: 'unit_command', column: 'asked_by' },
    { table: 'event', column: 'assignee_id' },
  ],
});
