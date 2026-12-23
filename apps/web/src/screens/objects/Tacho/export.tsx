// The export a control or an auditor asks for, and the driver's own copy: one zip of the originals
// over a period, with MISSING.txt beside them. The server names the file, so this is a plain link.

import { TACHO_DUE_DAYS } from '@routly/contract';
import { useState } from 'react';
import { OrganizationZone } from '@/components/domain/OrganizationZone';
import { Download } from '@/components/icons';
import { Button, buttonStyles } from '@/components/ui/button';
import { Row } from '@/components/ui/field';
import { DateField } from '@/components/ui/field/date';
import { Modal } from '@/components/ui/modal';
import { lastDays } from '@/domain/time';
import { m } from '@/paraglide/messages.js';
import { organizationZone } from '@/readerZone';

export function ExportDialog({
  driver,
  onClose,
}: {
  /** Set for the driver's copy: that driver's card files only. */
  driver?: { id: string; name: string };
  onClose: () => void;
}) {
  // The default asks for the stretch one download of the card or the unit is due to cover.
  const period = lastDays(
    driver ? TACHO_DUE_DAYS.driver : TACHO_DUE_DAYS.vehicle,
    organizationZone(),
  );
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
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
          <DateField
            zone={organizationZone()}
            value={from}
            max={to}
            onChange={(e) => setFrom(e.currentTarget.value)}
          />
        </Row>
        <Row label={m.tacho_field_to()}>
          <DateField
            zone={organizationZone()}
            value={to}
            min={from}
            onChange={(e) => setTo(e.currentTarget.value)}
          />
        </Row>
        <OrganizationZone />
      </div>
    </Modal>
  );
}
