// The dialog that adds a driver: a name, and what is known of the rest. Identifiers and
// assignments are added from the driver's panel once they exist.

import { useState } from 'react';
import { api, type Driver, type DriverBody, useSend } from '@/api';
import { Button } from '@/components/ui/button';
import { Input, Row } from '@/components/ui/field';
import { DateField } from '@/components/ui/field/date';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

export function NewDriver({
  onClose,
  onMade,
}: {
  onClose: () => void;
  onMade: (driver: Driver) => void;
}) {
  const { send, busy, error } = useSend();
  const [name, setName] = useState('');
  const [number, setNumber] = useState('');
  const [since, setSince] = useState('');

  const save = async () => {
    const body: DriverBody = {
      name: name.trim(),
      employeeNumber: number.trim() || null,
      trackingSince: since || null,
    };
    const made = await send(() => api.post<Driver>('/drivers', body));
    if (made) onMade(made);
  };

  return (
    <Modal
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      title={m.objects_dialog_new_driver_title()}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          <Button variant="accent" disabled={busy || !name.trim()} onClick={() => void save()}>
            {m.common_button_save()}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !busy) void save();
        }}
      >
        <Problem error={error} />
        <Row label={m.common_term_name()}>
          <Input autoFocus value={name} onChange={(e) => setName(e.currentTarget.value)} />
        </Row>
        <Row label={m.objects_field_employee_number()}>
          <Input value={number} onChange={(e) => setNumber(e.currentTarget.value)} />
        </Row>
        <Row label={m.objects_field_tracking_since()} hint={m.objects_tip_tracking_since()}>
          <DateField
            clearable
            placeholder={m.common_badge_none()}
            value={since}
            onChange={(e) => setSince(e.currentTarget.value)}
          />
        </Row>
      </form>
    </Modal>
  );
}
