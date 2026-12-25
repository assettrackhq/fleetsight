// One driver beside the list: who they are, the identifiers that name them and the vehicles they
// drove. A change to a detail is kept at once, as a unit group's is; Erase is under the ⋯ and asks
// first. Everything but the reading is for those who may write drivers.

import { useState } from 'react';
import { api, type Driver, type DriverDetail, type DriverPatch, useLoad, useSend } from '@/api';
import { useLooks, WhoLooked } from '@/components/domain/WhoLooked';
import { CalendarDays, CircleDot, Hash, UserRound, Users, VehicleFront } from '@/components/icons';
import { FailedState, Skeletons } from '@/components/ui/feedback';
import { DateField } from '@/components/ui/field/date';
import { MoreMenu } from '@/components/ui/menu';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { RowGroup, SegmentRow, TextRow, ValueRow } from '@/components/ui/setting-rows';
import { date } from '@/format';
import { m } from '@/paraglide/messages.js';
import { useMe } from '../Shell';
import { DriverAssignments } from './assignments';
import { DriverIdents } from './idents';

export function DriverPanel({
  id,
  mayWrite,
  onClose,
  onChanged,
}: {
  id: string;
  mayWrite: boolean;
  onClose: () => void;
  /** Something about this driver changed, so the list beside the panel asks again. */
  onChanged: () => void;
}) {
  const path = `/drivers/${encodeURIComponent(id)}`;
  const { data, error: failed, reload } = useLoad<DriverDetail>(path);
  const { send, ask, busy, error } = useSend();
  const [erasing, setErasing] = useState(false);
  const looked = useLooks(useMe(), [id]);
  const driver = data?.driver;
  // An erased driver has nothing left to correct.
  const editable = mayWrite && !!driver && !driver.erasedAt;

  const changed = () => {
    reload();
    onChanged();
  };
  /** A picker's change: a refusal stays on the page's error line. */
  const patch = async (body: DriverPatch): Promise<boolean> => {
    const saved = await send(() => api.patch<Driver>(path, body));
    if (!saved) return false;
    changed();
    return true;
  };
  /** A dialog's change: a rejection reaches the dialog that took the edit. */
  const save = async (body: DriverPatch): Promise<unknown> => {
    await ask(() => api.patch<Driver>(path, body));
    changed();
    return true;
  };
  const erase = async () => {
    const done = await send(
      () => api.post<Driver>(`${path}/erase`),
      m.objects_receipt_driver_erased(),
    );
    setErasing(false);
    if (done) changed();
  };

  return (
    <Panel
      title={
        !driver
          ? m.common_term_driver()
          : driver.erasedAt
            ? m.objects_text_erased_driver_name()
            : driver.name
      }
      foldable={false}
      expandable={false}
      onClose={onClose}
      menu={
        <MoreMenu
          items={
            editable
              ? [
                  {
                    label: m.objects_menu_erase_driver(),
                    danger: true,
                    onSelect: () => setErasing(true),
                  },
                ]
              : []
          }
        />
      }
    >
      <Problem error={error ?? failed} />
      {!driver ? (
        failed ? (
          <FailedState title={m.common_error_unreachable()} error={failed} onRetry={reload} />
        ) : (
          <Skeletons n={4} className="mx-4 my-2 h-8" />
        )
      ) : (
        <>
          <RowGroup title={m.objects_panel_details()}>
            <TextRow
              icon={UserRound}
              label={m.common_term_name()}
              disabled={!editable || busy}
              value={driver.name}
              blank={false}
              onChange={(name) => save({ name })}
            />
            <TextRow
              icon={Hash}
              label={m.objects_field_employee_number()}
              disabled={!editable || busy}
              value={driver.employeeNumber ?? ''}
              onChange={(text) => save({ employeeNumber: text || null })}
            />
            <SegmentRow
              icon={CircleDot}
              label={m.common_term_status()}
              disabled={!editable || busy}
              value={driver.status}
              onChange={(status) => void patch({ status })}
              options={[
                { value: 'active', label: m.common_badge_active() },
                { value: 'left', label: m.objects_badge_driver_left() },
              ]}
            />
            <div className="flex items-center gap-2 px-2 py-1">
              <CalendarDays className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{m.objects_field_tracking_since()}</span>
              <DateField
                clearable
                disabled={!editable || busy}
                aria-label={m.objects_field_tracking_since()}
                placeholder={m.common_badge_none()}
                value={driver.trackingSince ?? ''}
                onChange={(e) => void patch({ trackingSince: e.currentTarget.value || null })}
              />
            </div>
            <ValueRow
              icon={Users}
              label={m.driverGroups_tab_groups()}
              value={
                data.groups
                  .map((one) =>
                    one.deletedAt
                      ? m.driverGroups_text_deleted_membership({ name: one.name })
                      : one.name,
                  )
                  .join(', ') || m.common_badge_none()
              }
            />
            <ValueRow
              icon={VehicleFront}
              label={m.objects_table_current_unit()}
              value={data?.current?.vehicleName ?? m.common_badge_none()}
            />
            {driver.erasedAt ? (
              <p className="px-2 py-1.5 text-label text-muted-foreground">
                {m.objects_text_driver_erased({ day: date(new Date(driver.erasedAt)) })}
              </p>
            ) : null}
          </RowGroup>
          <DriverIdents
            driverId={id}
            idents={data?.idents ?? []}
            mayWrite={editable}
            onChanged={changed}
          />
          <DriverAssignments
            key={driver.erasedAt ?? 'active'}
            driverId={id}
            mayWrite={editable}
            onChanged={changed}
          />
          {looked ? (
            <RowGroup title={m.objects_panel_driver_looked()}>
              <div className="px-2">
                <WhoLooked page={looked} targets={[id]} />
              </div>
            </RowGroup>
          ) : null}
        </>
      )}
      <Confirm
        open={erasing}
        onClose={() => setErasing(false)}
        onConfirm={() => void erase()}
        title={m.objects_dialog_erase_driver_title({ name: driver?.name ?? '' })}
        body={m.objects_dialog_erase_driver_body()}
        verb={m.objects_dialog_erase_driver_confirm()}
        danger
        busy={busy}
      />
    </Panel>
  );
}
