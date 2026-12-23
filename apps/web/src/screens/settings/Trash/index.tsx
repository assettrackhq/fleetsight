// The Trash section: what this organisation deleted and may restore, newest first, with who deleted
// it and how long it can come back. Dropping a record for good stays with owners.

import { useState } from 'react';
import { can } from '@/access';
import { api, type TrashItem, type TrashList, useLoad, useSend } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { Trash2 } from '@/components/icons';
import { EmptyState } from '@/components/ui/feedback';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { PAGE_SIZE, Pager } from '@/components/ui/pager';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { SectionHead } from '../SectionHead';
import { useMe } from '../Shell';
import { TrashTable } from './table';

export const restoreTrash = (item: TrashItem) => api.post<TrashItem>(`/trash/${item.id}/restore`);

export const dropTrash = (item: TrashItem) => api.del(`/trash/${item.id}`);

export function TrashSettings() {
  const me = useMe();
  const { params, set, page, setPage } = useUrlFilters();
  const q = params.get('q')?.trim() ?? '';
  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (q) query.set('q', q);
  const { data, error: loadError, reload } = useLoad<TrashList>(`/trash?${query}`);
  const { send, error } = useSend();
  const [dropping, setDropping] = useState<TrashItem | null>(null);
  const mayDrop = can(me, 'users.write');
  const last = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 1)));

  async function restore(item: TrashItem) {
    await send(() => restoreTrash(item), m.settings_receipt_trash_restored({ label: item.label }));
    reload();
  }

  async function drop() {
    const item = dropping;
    if (!item) return;
    // Closed first: a refusal shows on the page, which the dialog would cover.
    setDropping(null);
    await send(() => dropTrash(item), m.settings_receipt_trash_dropped({ label: item.label }));
    reload();
  }

  return (
    <>
      <SectionHead />
      <Problem error={error ?? loadError} />
      <div className="grid gap-3">
        <FindBar
          placeholder={m.settings_field_search_trash()}
          chips={q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []}
          picks={[]}
          onText={(text) => set('q', text || null)}
        />
        <TrashTable
          items={data?.items}
          loading={!data && !loadError}
          mayDrop={mayDrop}
          onRestore={(item) => void restore(item)}
          onDrop={setDropping}
          empty={
            <EmptyState
              icon={<Trash2 className="size-5" />}
              title={q ? m.common_empty_nothing_matches() : m.settings_empty_no_trash()}
            />
          }
          pager={
            data ? (
              <Pager
                page={page}
                pages={last}
                onPage={setPage}
                className="border-t border-border px-4 py-3"
              />
            ) : null
          }
        />
      </div>
      <Confirm
        open={dropping !== null}
        onClose={() => setDropping(null)}
        onConfirm={() => void drop()}
        title={m.settings_dialog_trash_drop({ label: dropping?.label ?? '' })}
        body={m.settings_dialog_trash_drop_body()}
        verb={m.settings_button_delete_forever()}
        danger
      />
    </>
  );
}
