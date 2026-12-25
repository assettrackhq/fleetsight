// Objects → Drivers: the people who drive the fleet. The list opens a driver beside it, with the
// identifiers that name them and the vehicles they drove. Adding and correcting is for those who
// may write drivers; everyone who may read them sees the same list.

import { useState } from 'react';
import { can } from '@/access';
import { type DriverGroup, type DriverList, type DriverRow, useLoad } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { UserRound } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Select } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { PAGE_SIZE, Pager } from '@/components/ui/pager';
import { type Column, DataTable } from '@/components/ui/table';
import { useDriverGroups } from '@/domain/driverGroups';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { DriverStatus } from './look';
import { NewDriver } from './new';
import { DriverPanel } from './panel';

type Line = DriverRow & { id: string };

export function DriversPage() {
  const mayWrite = can(useMe(), 'drivers.write');
  const { params, set, page, setPage } = useUrlFilters();
  const q = params.get('q') ?? '';
  const status = params.get('status') ?? '';
  const groupId = params.get('group') ?? '';
  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (q) query.set('q', q);
  if (status) query.set('status', status);
  if (groupId) query.set('groupId', groupId);
  const { groups, error: groupsError } = useDriverGroups();
  const { data, error: failed, reload } = useLoad<DriverList>(`/drivers?${query}`);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const rows: Line[] | undefined = data?.drivers.map((row) => ({ ...row, id: row.driver.id }));
  const picked = groups?.find((one) => one.id === groupId) ?? null;
  const groupName = (one: DriverGroup) =>
    one.deletedAt ? m.driverGroups_text_deleted_membership({ name: one.name }) : one.name;

  const columns: Column<Line>[] = [
    {
      key: 'name',
      header: m.common_term_name(),
      cell: ({ driver }) =>
        driver.erasedAt ? (
          <span className="text-muted-foreground">{m.objects_text_erased_driver_name()}</span>
        ) : (
          <span className="font-medium">{driver.name}</span>
        ),
    },
    {
      key: 'number',
      header: m.objects_table_employee_number(),
      hide: 'sm',
      cell: ({ driver }) => (
        <span className="text-muted-foreground tabular-nums">{driver.employeeNumber}</span>
      ),
    },
    {
      key: 'status',
      header: m.common_term_status(),
      cell: ({ driver }) => <DriverStatus driver={driver} />,
    },
    {
      key: 'groups',
      header: m.driverGroups_tab_groups(),
      hide: 'md',
      cell: ({ groups: memberships }) => (
        <span className="text-muted-foreground">
          {memberships
            .map((one) =>
              one.deletedAt ? m.driverGroups_text_deleted_membership({ name: one.name }) : one.name,
            )
            .join(', ') || m.common_badge_none()}
        </span>
      ),
    },
    {
      key: 'unit',
      header: m.objects_table_current_unit(),
      hide: 'md',
      cell: ({ current }) => <span className="text-muted-foreground">{current?.vehicleName}</span>,
    },
  ];

  return (
    <>
      <Problem error={failed ?? groupsError} />
      <SplitView
        editor
        aside={
          openId ? (
            <DriverPanel
              key={openId}
              id={openId}
              mayWrite={mayWrite}
              onClose={() => setOpenId(null)}
              onChanged={reload}
            />
          ) : null
        }
      >
        <div className="grid gap-3">
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1">
              <FindBar
                placeholder={m.objects_field_search_drivers()}
                chips={[
                  ...(q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []),
                  ...(groupId
                    ? [
                        {
                          key: 'group',
                          label: picked ? groupName(picked) : m.driverGroups_text_unknown_group(),
                          onRemove: () => set('group', null),
                        },
                      ]
                    : []),
                ]}
                picks={[]}
                onText={(text) => set('q', text)}
                {...(mayWrite
                  ? {
                      create: {
                        label: m.objects_button_new_driver(),
                        onSelect: () => setAdding(true),
                      },
                    }
                  : {})}
              />
            </div>
            <Select
              value={groupId}
              aria-label={m.driverGroups_field_group()}
              onChange={(e) => set('group', e.currentTarget.value || null)}
              className="w-full sm:w-auto"
            >
              <option value="">{m.driverGroups_select_all()}</option>
              {groups
                ?.filter((one) => !one.deletedAt || one.id === groupId)
                .map((one) => (
                  <option key={one.id} value={one.id}>
                    {groupName(one)}
                  </option>
                ))}
              {groupId && groups && !picked ? (
                <option value={groupId}>{m.driverGroups_text_unknown_group()}</option>
              ) : null}
            </Select>
            <Select
              value={status}
              aria-label={m.common_term_status()}
              onChange={(e) => set('status', e.currentTarget.value || null)}
              className="w-auto"
            >
              <option value="">{m.objects_select_all_statuses()}</option>
              <option value="active">{m.common_badge_active()}</option>
              <option value="left">{m.objects_badge_driver_left()}</option>
            </Select>
          </div>
          {picked?.deletedAt ? (
            <p role="status" className="text-body text-warning">
              {m.driverGroups_error_deleted_filter()}
            </p>
          ) : null}
          <Card className="overflow-hidden p-0">
            <DataTable
              rows={rows}
              loading={!data && !failed}
              columns={columns}
              active={openId}
              onRowClick={(row) => setOpenId(row.id)}
              empty={
                <EmptyState
                  icon={<UserRound />}
                  title={
                    q || status || groupId
                      ? m.common_empty_nothing_matches()
                      : m.objects_empty_no_drivers()
                  }
                />
              }
            />
          </Card>
          {data ? (
            <Pager
              page={data.page}
              pages={Math.ceil(data.total / data.pageSize)}
              onPage={setPage}
            />
          ) : null}
        </div>
      </SplitView>
      {adding ? (
        <NewDriver
          onClose={() => setAdding(false)}
          onMade={(driver) => {
            setAdding(false);
            reload();
            setOpenId(driver.id);
          }}
        />
      ) : null}
    </>
  );
}
