// A current live-driver picker with real server paging. The selected set holds every current member,
// while DataTable edits only this page, so a page or search change never drops hidden selections.
import { useState } from 'react';
import { type DriverList, type DriverRow, useLoad } from '@/api';
import { UserRound } from '@/components/icons';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { Pager } from '@/components/ui/pager';
import { type Column, DataTable } from '@/components/ui/table';
import { m } from '@/paraglide/messages.js';

export const DRIVER_GROUP_PAGE_SIZE = 30;
type Line = DriverRow & { id: string };

export function DriverMembers({
  groupId,
  members,
  editable,
  busy,
  onMembers,
}: {
  groupId: string | null;
  members: string[];
  editable: boolean;
  busy: boolean;
  onMembers: (ids: string[]) => void;
}) {
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const query = new URLSearchParams({
    status: 'active',
    page: String(page),
    pageSize: String(DRIVER_GROUP_PAGE_SIZE),
  });
  if (q.trim()) query.set('q', q.trim());
  // A deleted group is a readable current roster, not a picker of unrelated possible additions.
  if (!editable && groupId) query.set('groupId', groupId);
  const { data, error } = useLoad<DriverList>(`/drivers?${query}`);
  const lines: Line[] | undefined = data?.drivers.map((row) => ({
    ...row,
    id: row.driver.id,
  }));
  const selected = new Set(members);
  const write = editable && !busy;
  const flip = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    onMembers([...next]);
  };
  const columns: Column<Line>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: ({ driver }) => <span className="font-medium">{driver.name}</span>,
    },
    {
      key: 'number',
      header: m.objects_field_employee_number(),
      hide: 'sm',
      cell: ({ driver }) => <span className="text-muted-foreground">{driver.employeeNumber}</span>,
    },
  ];

  return (
    <div className="grid gap-3">
      <SearchField
        aria-label={m.driverGroups_field_search_members()}
        placeholder={m.driverGroups_field_search_members()}
        value={q}
        onChange={(event) => {
          setQ(event.currentTarget.value);
          setPage(1);
        }}
      />
      <Problem error={error} />
      <Card className="overflow-hidden p-0">
        <DataTable
          rows={lines}
          loading={!data && !error}
          columns={columns}
          {...(write
            ? {
                selected,
                onSelect: (ids: Set<string>) => onMembers([...ids]),
                onRowClick: (line: Line) => flip(line.id),
              }
            : {})}
          empty={
            <EmptyState
              icon={<UserRound />}
              title={q ? m.common_empty_nothing_matches() : m.driverGroups_empty_no_members()}
            />
          }
        />
      </Card>
      {data ? (
        <Pager
          page={Math.min(page, Math.max(1, Math.ceil(data.total / data.pageSize)))}
          pages={Math.ceil(data.total / data.pageSize)}
          onPage={setPage}
        />
      ) : null}
    </div>
  );
}
