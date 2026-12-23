// The alert as it stands in the editor, saved or not, run over one unit's last days: what it would
// have fired, in the firings table's columns. Nothing is written.

import type { AlertTest, AlertTestBody, TestFiring } from '@routly/contract';
import { useState } from 'react';
import { api, useSend } from '@/api';
import { OrganizationZone } from '@/components/domain/OrganizationZone';
import { CalendarDays, History, Play, VehicleFront } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { PickRow, SectionRows } from '@/components/ui/setting-rows';
import { type Column, DataTable } from '@/components/ui/table';
import { dayAt } from '@/format';
import { m } from '@/paraglide/messages.js';
import { knowsOrganizationZone, organizationZone } from '@/readerZone';
import { FIRING_NAME, zoneColumn, zoneOf } from '@/screens/log/Alerts';
import { bodyOf } from './draft';
import type { Draft, Places } from './model';
import { NumberRow } from './rows';

type Named = { id: string; name: string };
type Row = TestFiring & { id: string };

/** The firings table's columns; the zone only when a firing carries one. */
const columnsOf = (zone: boolean): Column<Row>[] => [
  {
    key: 'at',
    header: m.common_term_time(),
    cell: (f) => <span className="tabular-nums">{dayAt(f.at, organizationZone())}</span>,
  },
  {
    key: 'edge',
    header: m.settings_table_edge(),
    cell: (f) => (
      <span className="text-muted-foreground">
        {f.edge === 'start' ? m.common_term_start() : m.common_term_end()}
      </span>
    ),
  },
  ...(zone ? [zoneColumn<Row>()] : []),
  {
    key: 'result',
    header: m.settings_table_result(),
    cell: (f) => (
      <Badge tone={f.status === 'fired' ? 'success' : 'warning'}>{FIRING_NAME[f.status]()}</Badge>
    ),
  },
];

export function TestPanel({
  edit,
  units,
  places,
  name,
  onBack,
  onClose,
  flat = false,
}: {
  edit: Draft;
  units: Named[];
  places: Places;
  /** The alert's name, the way back. */
  name: string;
  onBack: () => void;
  onClose: () => void;
  /** Flat inside the Settings window's pane rather than a side panel. */
  flat?: boolean;
}) {
  const only = edit.units.groupIds.length === 0 ? edit.units.unitIds : [];
  const [unitId, setUnitId] = useState(only.length === 1 ? (only[0] as string) : '');
  const [days, setDays] = useState(1);
  const [held, setAnswer] = useState<{ inputs: string; test: AlertTest } | null>(null);
  const { send, busy, error } = useSend();
  const alert = bodyOf(edit, places);

  // An answer is shown only for the inputs it was run with, so a changed input drops it.
  const inputs = JSON.stringify([unitId, days, alert]);
  const answer = held?.inputs === inputs ? held.test : null;

  const run = async () => {
    if (!alert || !unitId) return;
    setAnswer(null);
    const body: AlertTestBody = { alert, unitId, days };
    const got = await send(() => api.post<AlertTest>('/alerts/test', body));
    if (got) setAnswer({ inputs, test: got });
  };

  return (
    <Panel
      title={m.settings_tab_test()}
      onBack={onBack}
      path={[{ label: name, onSelect: onBack }]}
      foldable={false}
      expandable={false}
      onClose={onClose}
      flat={flat}
      footer={
        <div className="flex justify-end">
          <Button variant="accent" disabled={busy || !alert || !unitId} onClick={() => void run()}>
            <Play className="size-4" />
            {m.settings_button_run()}
          </Button>
        </div>
      }
    >
      <SectionRows>
        <PickRow
          icon={VehicleFront}
          label={m.common_term_unit()}
          options={[
            { value: '', label: m.common_badge_none() },
            ...units.map((u) => ({ value: u.id, label: u.name })),
          ]}
          value={unitId}
          onChange={setUnitId}
        />
        <NumberRow
          icon={CalendarDays}
          label={m.settings_field_days()}
          value={days}
          onChange={(n) => setDays(Math.max(1, Math.round(n ?? 1)))}
        />
      </SectionRows>
      <div className={flat ? 'grid gap-2 px-0 pb-3' : 'grid gap-2 px-2 pb-3'}>
        <Problem error={error} />
        {answer && knowsOrganizationZone() ? <OrganizationZone /> : null}
        {answer && !knowsOrganizationZone() ? (
          <p className="text-label text-muted-foreground">
            {m.common_text_times_zone({ zone: organizationZone() })}
          </p>
        ) : null}
        {answer ? (
          <DataTable
            rows={answer.firings.map((f, i) => ({ ...f, id: String(i) }))}
            columns={columnsOf(answer.firings.some((f) => zoneOf(f) !== ''))}
            empty={<EmptyState icon={<History />} title={m.settings_empty_no_firings()} />}
            after={
              answer.more ? (
                <p className="px-4 py-2 text-body text-muted-foreground">
                  {m.settings_text_test_more({ count: answer.firings.length, total: answer.total })}
                </p>
              ) : null
            }
          />
        ) : null}
      </div>
    </Panel>
  );
}
