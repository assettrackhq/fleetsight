// Starts counting a vehicle's 90 days from a day a person names, before any file of it arrives.

import { useState } from 'react';
import { api, type TachoUnit, type TachoUnitBody, type Units, useLoad, useSend } from '@/api';
import { OrganizationZone } from '@/components/domain/OrganizationZone';
import { Button } from '@/components/ui/button';
import { Row, Select } from '@/components/ui/field';
import { DateField } from '@/components/ui/field/date';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { todayYmd } from '@/domain/time';
import { date } from '@/format';
import { m } from '@/paraglide/messages.js';
import { knowsOrganizationZone, organizationZone } from '@/readerZone';

export function TrackDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { data: fleet, error: failed } = useLoad<Units>('/vehicles');
  const { send, busy, error } = useSend();
  const [vehicle, setVehicle] = useState('');
  // The day is stored, so where this browser cannot tell the organization's today none is offered.
  const [from, setFrom] = useState(knowsOrganizationZone() ? todayYmd(organizationZone()) : '');

  const save = async () => {
    const done = await send(
      () =>
        api.put<TachoUnit>(`/tacho/units/${encodeURIComponent(vehicle)}`, {
          trackedFrom: from,
        } satisfies TachoUnitBody),
      m.tacho_receipt_tracked({ day: date(from) }),
    );
    if (done) onDone();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={m.tacho_dialog_track_title()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="accent" disabled={busy || !vehicle || !from} onClick={() => void save()}>
            {m.common_button_save()}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Problem error={failed ?? error} />
        <Row label={m.common_term_unit()}>
          <Select value={vehicle} onChange={(e) => setVehicle(e.currentTarget.value)}>
            <option value="">{m.tacho_select_pick_vehicle()}</option>
            {fleet?.vehicles.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.name}
              </option>
            ))}
          </Select>
        </Row>
        <Row label={m.tacho_field_tracked_from()} hint={m.tacho_tip_tracked_from()}>
          <DateField
            zone={organizationZone()}
            value={from}
            onChange={(e) => setFrom(e.currentTarget.value)}
          />
        </Row>
        <OrganizationZone />
      </div>
    </Modal>
  );
}
