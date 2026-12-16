// Tasks: what the unit's alerts asked of people, with their status and assignee, apart from the
// trips and parking of its events. Across many units, one table with the unit each task is on.

import { type EventPage, type People, useLoad } from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { ClipStack } from '@/components/icons';
import { useGo } from '@/components/nav';
import { EmptyState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { type Column, DataTable } from '@/components/ui/table';
import { m } from '@/paraglide/messages.js';
import { ChartBody } from './custom';
import { ChartRows, charted, countOf } from './custom-panel';
import { columnsOf, type Row, Rows, STATUS, TASK_FIELDS, useTaskTypes, type Who } from './events';
import { type BodyProps, keeps, type Source, unitsQuery } from './model';

/** The scope's tasks over the period, newest first, the unit leading each row. */
function ManyRows({ scope, config, period }: BodyProps) {
  const navigate = useGo();
  // shortcut: the newest 100 of the period only; page through once a fleet holds more in a span.
  const { data } = useLoad<EventPage>(
    `/events?${unitsQuery(scope)}&from=${period.from}&to=${period.to}&pageSize=${PAGE_SIZE.period}`,
    POLL_MS.slow,
  );
  const { data: people } = useLoad<People>('/users');
  if (!data) return <Skeletons n={4} className={ROW_SKELETON} />;
  const named = new Map(data.events.map((c) => [c.event.id, c.vehicleName ?? '—']));
  const rows: Row[] = data.events
    .map((c) => c.event)
    .filter((e) => keeps(config, 'status', e.reviewStatus) && keeps(config, 'type', e.type))
    .map((e) => ({ id: e.id, at: e.occurredAt, kind: 'task', task: e }));
  const who: Who = (id) => people?.users.find((u) => u.id === id)?.name ?? '—';
  const unit: Column<Row> = {
    key: 'unit',
    header: m.common_term_unit(),
    cell: (r) => named.get(r.id),
    sort: (r) => named.get(r.id) ?? null,
  };
  return (
    <DataTable
      dense
      height="h-full"
      rows={rows}
      columns={[unit, ...columnsOf(config, who, ['task'])]}
      onRowClick={(r) => navigate(`/events/${r.id}`)}
      empty={<EmptyState icon={<ClipStack />} title={m.unit_empty_no_tasks()} />}
    />
  );
}

function Body(props: BodyProps) {
  if (charted(props.config.show)) return <ChartBody {...props} />;
  if (!props.scope.unit) return <ManyRows {...props} />;
  return <Rows {...props} allowed={['task']} />;
}

export const TASKS: Source = {
  key: 'tasks',
  label: m.common_term_tasks(),
  icon: ClipStack,
  // A task's row is its own; the chronology's list would draw it under the trip or stop it is in.
  shows: ['table', 'number', 'line', 'bars'],
  many: ['table', 'number', 'line', 'bars'],
  defaults: { show: 'table', fields: ['type', 'status', 'assignee'], only: {} },
  size: { w: 3, h: 4 },
  flush: (show) => !charted(show),
  useFields: () => TASK_FIELDS,
  useOnly: (scope) => [STATUS, useTaskTypes(scope)],
  Body,
  chart: countOf(m.common_term_tasks(), 'events', m.unit_term_tasks_word()),
  Extra: ChartRows,
};
