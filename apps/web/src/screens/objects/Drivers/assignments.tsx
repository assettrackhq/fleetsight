// The vehicles a driver drove and when, newest first. Those said by hand can be corrected or
// removed; the ones read from a tachograph file, a key or the app are the record and stay as read.

import { useEffect, useState } from 'react';
import {
  api,
  type DriverAssignment,
  type DriverAssignments as Page,
  useLoad,
  useSend,
} from '@/api';
import { Pencil, Plus } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { deleteItem, MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { Pager } from '@/components/ui/pager';
import { ActionRow, RowGroup } from '@/components/ui/setting-rows';
import { at } from '@/format';
import { m } from '@/paraglide/messages.js';
import { AssignmentForm } from './assignment-form';
import { sourceName } from './look';

const PAGE_SIZE = 10;

export function DriverAssignments({
  driverId,
  mayWrite,
  onChanged,
}: {
  driverId: string;
  mayWrite: boolean;
  onChanged: () => void;
}) {
  const path = `/drivers/${encodeURIComponent(driverId)}`;
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  const { data, error: failed, reload } = useLoad<Page>(`${path}/assignments?${query}`);
  const { send, busy, error } = useSend();
  const [form, setForm] = useState<{ edit?: DriverAssignment } | null>(null);
  const [removing, setRemoving] = useState<DriverAssignment | null>(null);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  // Removing the last assignment on a later page leaves that page past the end.
  useEffect(() => {
    if (data && page > pages) setPage(pages);
  }, [data, page, pages]);

  const changed = () => {
    reload();
    onChanged();
  };
  const remove = async () => {
    if (!removing) return;
    const done = await send(
      () => api.del(`${path}/assignments/${encodeURIComponent(removing.id)}`),
      m.objects_receipt_assignment_removed(),
    );
    setRemoving(null);
    if (done !== undefined) changed();
  };

  return (
    <RowGroup title={m.objects_panel_driver_assignments()}>
      <Problem error={error ?? failed} />
      {data && data.assignments.length === 0 ? (
        <p className="px-2 py-1.5 text-label text-muted-foreground">
          {m.objects_empty_no_assignments()}
        </p>
      ) : null}
      {(data?.assignments ?? []).map((a) => (
        <div key={a.id} className="flex items-start gap-2 px-2 py-1.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2">
              <span className="truncate">{a.vehicleName}</span>
              <Badge>{sourceName(a.source)}</Badge>
            </div>
            <div className="text-label text-muted-foreground tabular-nums">
              {a.endedAt
                ? m.objects_text_assigned_from_to({ from: at(a.beganAt), to: at(a.endedAt) })
                : m.objects_text_assigned_since({ from: at(a.beganAt) })}
            </div>
          </div>
          {mayWrite && a.source === 'manual' ? (
            <MoreMenu
              items={[
                {
                  label: m.common_button_edit(),
                  icon: <Pencil />,
                  onSelect: () => setForm({ edit: a }),
                },
                deleteItem(() => setRemoving(a)),
              ]}
            />
          ) : null}
        </div>
      ))}
      {data && data.total > PAGE_SIZE ? (
        <Pager page={data.page} pages={pages} onPage={setPage} className="px-2 py-1" />
      ) : null}
      {mayWrite ? (
        <ActionRow
          icon={Plus}
          label={m.objects_button_add_assignment()}
          onClick={() => setForm({})}
        />
      ) : null}
      {form ? (
        <AssignmentForm
          path={path}
          edit={form.edit}
          onClose={() => setForm(null)}
          onDone={() => {
            setForm(null);
            changed();
          }}
        />
      ) : null}
      <Confirm
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={() => void remove()}
        title={m.objects_dialog_remove_assignment_title()}
        body={m.objects_dialog_remove_assignment_body({ unit: removing?.vehicleName ?? '' })}
        verb={m.common_button_delete()}
        danger
        busy={busy}
      />
    </RowGroup>
  );
}
