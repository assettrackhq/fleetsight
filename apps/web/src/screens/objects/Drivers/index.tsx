// Objects → Drivers: the people who drive the fleet. The list opens a driver beside it, with the
// identifiers that name them and the vehicles they drove. Adding and correcting is for those who
// may write drivers; everyone who may read them sees the same list.

import { useState } from 'react';
import { can } from '@/access';
import { type DriverList, type DriverRow, useLoad } from '@/api';
import { FindBar } from '@/components/domain/FindBar';
import { UserRound } from '@/components/icons';
import { SplitView } from '@/components/layout/SplitView';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Select } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { Pager } from '@/components/ui/pager';
import { type Column, DataTable } from '@/components/ui/table';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { DriverStatus } from './look';
import { NewDriver } from './new';
import { DriverPanel } from './panel';

const PAGE_SIZE = 50;

type Line = DriverRow & { id: string };

export function DriversPage() {
  const mayWrite = can(useMe(), 'drivers.write');
  const { params, set, page, setPage } = useUrlFilters();
  const q = params.get('q') ?? '';
  const status = params.get('status') ?? '';
  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (q) query.set('q', q);
  if (status) query.set('status', status);
  const { data, error: failed, reload } = useLoad<DriverList>(`/drivers?${query}`);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const rows: Line[] | undefined = data?.drivers.map((row) => ({ ...row, id: row.driver.id }));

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
      key: 'unit',
      header: m.objects_table_current_unit(),
      hide: 'md',
      cell: ({ current }) => <span className="text-muted-foreground">{current?.vehicleName}</span>,
    },
  ];

  return (
    <>
      <Problem error={failed} />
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
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <FindBar
                placeholder={m.objects_field_search_drivers()}
                chips={q ? [{ key: 'q', label: q, onRemove: () => set('q', null) }] : []}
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
          <Card className="overflow-hidden p-0">
            <DataTable
              dense
              rows={rows}
              loading={!data}
              columns={columns}
              active={openId}
              onRowClick={(row) => setOpenId(row.id)}
              empty={
                <EmptyState
                  icon={<UserRound />}
                  title={
                    q || status ? m.common_empty_nothing_matches() : m.objects_empty_no_drivers()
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
