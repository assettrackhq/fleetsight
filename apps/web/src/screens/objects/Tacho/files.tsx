// Tachograph → Files, and Unmatched: the originals kept, newest first. Unmatched is the queue of
// files no vehicle or driver claimed, each waiting for a person to say whose it is.

import { useState } from 'react';
import { can } from '@/access';
import { type TachoFile, type TachoFileList, useLoad } from '@/api';
import { Download, Gauge } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Select } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { PAGE_SIZE, Pager } from '@/components/ui/pager';
import { type Column, DataTable } from '@/components/ui/table';
import { at, date, size } from '@/format';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { AssignDialog } from './assign';
import { TachoFrame } from './frame';
import { Completeness, identityOf, kindName, Signature } from './look';

export function FilesPage({ unmatched = false }: { unmatched?: boolean }) {
  const mayAssign = can(useMe(), 'tacho.upload');
  const { params, set, page, setPage } = useUrlFilters();
  const kind = params.get('kind') ?? '';
  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (kind) query.set('kind', kind);
  if (unmatched) query.set('matched', 'false');
  const { data, error: failed, reload } = useLoad<TachoFileList>(`/tacho/files?${query}`);
  const [assigning, setAssigning] = useState<TachoFile | null>(null);

  const columns: Column<TachoFile>[] = [
    {
      key: 'file',
      header: m.tacho_table_file(),
      cell: (file) => (
        <span className="grid">
          <span className="font-medium">{kindName(file.kind)}</span>
          <span className="text-caption text-muted-foreground">
            {file.fileName ?? ''} · {size(file.size)}
          </span>
        </span>
      ),
    },
    {
      key: 'identity',
      header: m.tacho_table_identity(),
      cell: (file) => <span className="tabular-nums">{identityOf(file)}</span>,
    },
    {
      key: 'belongs',
      header: m.tacho_table_belongs(),
      hide: 'sm',
      cell: (file) => (
        <span className="text-muted-foreground">{file.vehicle?.name ?? file.driver?.name}</span>
      ),
    },
    {
      key: 'days',
      header: m.tacho_table_days(),
      hide: 'md',
      cell: (file) =>
        file.firstDay && file.lastDay ? (
          <span className="tabular-nums">
            {date(file.firstDay)} – {date(file.lastDay)}
          </span>
        ) : null,
    },
    {
      key: 'state',
      header: m.common_term_status(),
      cell: (file) => (
        <span className="flex flex-wrap gap-1">
          <Completeness file={file} />
          <Signature file={file} />
        </span>
      ),
    },
    {
      key: 'received',
      header: m.tacho_table_received(),
      hide: 'lg',
      cell: (file) => <span className="text-muted-foreground">{at(file.receivedAt)}</span>,
    },
    {
      key: 'act',
      header: '',
      align: 'right',
      cell: (file) => (
        <span className="flex justify-end gap-1">
          {unmatched && mayAssign ? (
            <Button size="sm" variant="ghost" onClick={() => setAssigning(file)}>
              {m.tacho_button_assign()}
            </Button>
          ) : null}
          <a
            href={`/v1/tacho/files/${encodeURIComponent(file.id)}/original`}
            download
            aria-label={m.tacho_button_download()}
            title={m.tacho_button_download()}
            className="inline-grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted"
          >
            <Download className="size-4" />
          </a>
        </span>
      ),
    },
  ];

  const tools = (
    <Select
      value={kind}
      aria-label={m.tacho_table_file()}
      onChange={(e) => set('kind', e.currentTarget.value || null)}
      className="w-auto"
    >
      <option value="">{m.tacho_select_all_kinds()}</option>
      <option value="vu">{m.tacho_badge_vu()}</option>
      <option value="card">{m.tacho_badge_card()}</option>
    </Select>
  );

  return (
    <TachoFrame tools={tools} onUploaded={reload}>
      <Problem error={failed} />
      <Card className="overflow-hidden p-0">
        <DataTable
          dense
          rows={data?.files}
          loading={!data && !failed}
          columns={columns}
          empty={
            failed ? null : (
              <EmptyState
                icon={<Gauge />}
                title={
                  kind
                    ? m.common_empty_nothing_matches()
                    : unmatched
                      ? m.tacho_empty_unmatched()
                      : m.tacho_empty_files()
                }
                {...(kind ? {} : { text: m.tacho_text_drop() })}
              />
            )
          }
        />
      </Card>
      {data ? (
        <Pager page={data.page} pages={Math.ceil(data.total / data.pageSize)} onPage={setPage} />
      ) : null}
      {assigning ? (
        <AssignDialog
          file={assigning}
          onClose={() => setAssigning(null)}
          onDone={() => {
            setAssigning(null);
            reload();
          }}
        />
      ) : null}
    </TachoFrame>
  );
}
