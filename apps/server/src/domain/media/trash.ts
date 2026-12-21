// The trash kind of the library: a file row and its share links, with the file kept until the drop.
import { registerTrashKind } from '../trash/index.js';
import { removeStored } from './recordings.js';

registerTrashKind({
  kind: 'media',
  table: 'media',
  action: 'media.delete',
  children: [{ table: 'share_link', column: 'media_id' }],
  label: (row) =>
    row.title ? String(row.title) : `${row.kind} ${new Date(String(row.started_at)).toISOString()}`,
  purged: async (rows) => {
    for (const row of rows.media ?? [])
      if (row.status !== 'gone') await removeStored(String(row.storage_key));
  },
});
