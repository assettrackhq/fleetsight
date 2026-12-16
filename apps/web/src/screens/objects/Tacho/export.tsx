// The export a control or an auditor asks for, and the driver's own copy: one zip of the originals
// over a period, with MISSING.txt beside them. The server names the file, so this is a plain link.

import { useState } from 'react';
import { Download } from '@/components/icons';
import { Button, buttonStyles } from '@/components/ui/button';
import { Row } from '@/components/ui/field';
import { DateField } from '@/components/ui/field/date';
import { Modal } from '@/components/ui/modal';
import { day } from '@/format';
import { m } from '@/paraglide/messages.js';

const DAY_MS = 86_400_000;

export function ExportDialog({
  driver,
  onClose,
}: {
  /** Set for the driver's copy: that driver's card files only. */
  driver?: { id: string; name: string };
  onClose: () => void;
}) {
  // A driver's card holds about 28 days, a vehicle unit 90: the default asks for what one holds.
  const back = driver ? 28 : 90;
  const [from, setFrom] = useState(day(new Date(Date.now() - back * DAY_MS)));
  const [to, setTo] = useState(day(new Date()));
  const ready = from !== '' && to !== '' && from <= to;
  const query = new URLSearchParams({ from, to });
  if (driver) query.set('driverId', driver.id);

  return (
    <Modal
      open
      onClose={onClose}
      title={
        driver
          ? m.tacho_dialog_driver_copy_title({ name: driver.name })
          : m.tacho_dialog_export_title()
      }
      hint={driver ? m.tacho_tip_driver_copy() : m.tacho_tip_export()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {m.common_button_cancel()}
          </Button>
          {ready ? (
            <a
              href={`/v1/tacho/export?${query}`}
              download
              onClick={onClose}
              className={buttonStyles('accent', 'md')}
            >
              <Download className="size-4" /> {m.tacho_button_download()}
            </a>
          ) : (
            <Button variant="accent" disabled>
              <Download className="size-4" /> {m.tacho_button_download()}
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Row label={m.tacho_field_from()}>
          <DateField value={from} max={to} onChange={(e) => setFrom(e.currentTarget.value)} />
        </Row>
        <Row label={m.tacho_field_to()}>
          <DateField value={to} min={from} onChange={(e) => setTo(e.currentTarget.value)} />
        </Row>
      </div>
    </Modal>
  );
}
