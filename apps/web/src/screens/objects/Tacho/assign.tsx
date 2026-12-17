// Says whose an unmatched file is: a VU file gets a vehicle, a card file a driver, and the card's
// number becomes one of that driver's identifiers on the server.

import { useState } from 'react';
import {
  api,
  type DriverList,
  type TachoAssignBody,
  type TachoFile,
  type Units,
  useLoad,
  useSend,
} from '@/api';
import { Button } from '@/components/ui/button';
import { Input, Row, Select } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { identityOf } from './look';

export function AssignDialog({
  file,
  onClose,
  onDone,
}: {
  file: TachoFile;
  onClose: () => void;
  onDone: () => void;
}) {
  const card = file.kind === 'card';
  const [q, setQ] = useState('');
  const drivers = new URLSearchParams({ status: 'active', pageSize: '100' });
  if (q.trim()) drivers.set('q', q.trim());
  const { data: people, error: peopleFailed } = useLoad<DriverList>(
    card ? `/drivers?${drivers}` : null,
  );
  const { data: fleet, error: fleetFailed } = useLoad<Units>(card ? null : '/vehicles');
  const { send, busy, error } = useSend();
  const [owner, setOwner] = useState('');

  const save = async () => {
    const body: TachoAssignBody = card ? { driverId: owner } : { vehicleId: owner };
    const done = await send(
      () => api.patch<TachoFile>(`/tacho/files/${encodeURIComponent(file.id)}`, body),
      m.tacho_receipt_assigned(),
    );
    if (done) onDone();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={m.tacho_dialog_assign_title()}
      hint={
        card ? m.tacho_text_assign_card({ number: identityOf(file) }) : m.tacho_text_assign_vu()
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="accent" disabled={busy || !owner} onClick={() => void save()}>
            {m.tacho_button_assign()}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Problem error={peopleFailed ?? fleetFailed ?? error} />
        {card ? (
          <>
            <Input
              autoFocus
              value={q}
              placeholder={m.objects_field_search_drivers()}
              onChange={(e) => {
                setQ(e.currentTarget.value);
                setOwner('');
              }}
            />
            <Row label={m.common_term_driver()}>
              <Select value={owner} onChange={(e) => setOwner(e.currentTarget.value)}>
                <option value="">{m.tacho_select_pick_driver()}</option>
                {people?.drivers.map(({ driver }) => (
                  <option key={driver.id} value={driver.id}>
                    {driver.name}
                  </option>
                ))}
              </Select>
            </Row>
          </>
        ) : (
          <Row label={m.common_term_unit()}>
            <Select value={owner} onChange={(e) => setOwner(e.currentTarget.value)}>
              <option value="">{m.tacho_select_pick_vehicle()}</option>
              {fleet?.vehicles.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </Select>
          </Row>
        )}
      </div>
    </Modal>
  );
}
