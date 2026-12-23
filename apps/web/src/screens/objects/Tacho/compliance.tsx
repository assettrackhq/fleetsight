// A driver's infringements over a period, read from their card files. The reading is indicative,
// and the dialog says which rules it does not weigh, the zone it counts days in and the days it lacks.

import { TACHO_DUE_DAYS } from '@routly/contract';
import { useState } from 'react';
import { type TachoCompliance, useLoad } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { Row } from '@/components/ui/field';
import { DateField } from '@/components/ui/field/date';
import { Modal } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { type Column, DataTable } from '@/components/ui/table';
import type { Tone } from '@/components/ui/tone';
import { lastDays, MINUTE_MS } from '@/domain/time';
import { date, dayAt, span } from '@/format';
import { m } from '@/paraglide/messages.js';
import { organizationZone } from '@/readerZone';

type Infringement = TachoCompliance['infringements'][number];
type Severity = Infringement['severity'];

const SEVERITY: Record<Severity, { tone: Tone; label: () => string }> = {
  minor: { tone: 'warning', label: m.tacho_badge_minor },
  serious: { tone: 'danger', label: m.tacho_badge_serious },
  very_serious: { tone: 'danger', label: m.tacho_badge_very_serious },
};

export function ComplianceDialog({
  driver,
  onClose,
}: {
  driver: { id: string; name: string };
  onClose: () => void;
}) {
  // The default asks for the stretch one card download is due to cover.
  const period = lastDays(TACHO_DUE_DAYS.driver, organizationZone());
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const ready = from !== '' && to !== '' && from <= to;
  const path = ready
    ? `/tacho/drivers/${encodeURIComponent(driver.id)}/compliance?${new URLSearchParams({ from, to })}`
    : null;
  const { data, error } = useLoad<TachoCompliance>(path);

  const columns: Column<Infringement & { id: string }>[] = [
    {
      key: 'start',
      header: m.tacho_table_started(),
      cell: (row) => dayAt(row.start, organizationZone()),
    },
    {
      key: 'severity',
      header: m.tacho_table_severity(),
      cell: (row) => (
        <Badge tone={SEVERITY[row.severity].tone}>{SEVERITY[row.severity].label()}</Badge>
      ),
    },
    { key: 'message', header: m.tacho_table_rule(), cell: (row) => row.message },
    {
      key: 'measured',
      header: m.tacho_table_measured(),
      align: 'right',
      cell: (row) =>
        m.tacho_text_measured({
          measured: span(row.measuredMinutes * MINUTE_MS),
          limit: span(row.limitMinutes * MINUTE_MS),
        }),
    },
  ];

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={m.tacho_dialog_compliance_title({ name: driver.name })}
      hint={m.tacho_tip_compliance()}
      footer={
        <Button variant="ghost" onClick={onClose}>
          {m.common_button_close()}
        </Button>
      }
    >
      <div className="grid gap-3" data-testid="tacho-compliance">
        <div className="grid grid-cols-2 gap-3">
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
        </div>
        <Problem error={error} />
        {data ? (
          <>
            <p className="text-body text-muted-foreground">
              {m.tacho_text_compliance_basis({ files: data.files, zone: data.timeZone })}
            </p>
            {data.gaps.length > 0 ? (
              <p className="text-body text-warning">
                {m.tacho_text_compliance_gaps({
                  gaps: data.gaps
                    .map((g) =>
                      g.from === g.to ? date(g.from) : `${date(g.from)} – ${date(g.to)}`,
                    )
                    .join(', '),
                })}
              </p>
            ) : null}
            {data.infringements.length === 0 ? (
              <EmptyState title={m.tacho_empty_infringements()} />
            ) : (
              <DataTable
                rows={data.infringements.map((i, n) => ({ ...i, id: `${i.rule}-${i.start}-${n}` }))}
                columns={columns}
              />
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
