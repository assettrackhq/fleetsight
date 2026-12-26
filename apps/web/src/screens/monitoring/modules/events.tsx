import { useMemo, useState } from 'react';
import { type EventRow, type People, type Unit, useLoad } from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { timeColumn } from '@/components/domain/columns';
import { Beat, eventLine } from '@/components/domain/modules/feed.js';
import { DayBar } from '@/components/domain/modules/parts.js';
import { ClipStack } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { Select } from '@/components/ui/field';
import { Problem } from '@/components/ui/notice';
import { type Column, ColumnPicker, DataTable, useShownColumns } from '@/components/ui/table';
import { hasCamera } from '@/domain/camera';
import { CARD_META, eventName } from '@/domain/meta';
import type { When } from '@/domain/period';
import { speed } from '@/format';
import { m } from '@/paraglide/messages.js';
import { useAllEvents } from '../../unit/load.js';

const STATES = ['all', 'new', 'in_review', 'action_needed', 'done'] as const;

type EventsProps = {
  unit: Unit;
  when: When;
  picked: string | null;
  onEvent: (id: string) => void;
};

const useEvents = (unit: Unit, when: When) =>
  useAllEvents(
    `/events?unit=${unit.id}&from=${when.period.from}&to=${when.period.to}&pageSize=${PAGE_SIZE.period}`,
    POLL_MS.slow,
  );

export function EventsModule({ unit, when, picked, onEvent }: EventsProps) {
  const { data, error } = useEvents(unit, when);
  const { data: people, error: peopleError } = useLoad<People>('/users', POLL_MS.slow);
  const [state, setState] = useState<(typeof STATES)[number]>('all');
  const all = [...(data ?? [])].sort((a, b) =>
    a.event.occurredAt.localeCompare(b.event.occurredAt),
  );
  const rows = state === 'all' ? all : all.filter((r) => r.event.reviewStatus === state);
  const failed = error ?? peopleError;
  return (
    <>
      <DayBar when={when} unit={unit} metric="events">
        <Select
          aria-label={m.common_term_state()}
          value={state === 'all' ? '' : state}
          onChange={(e) => setState((e.currentTarget.value || 'all') as (typeof STATES)[number])}
          className="mt-2 w-full"
        >
          {STATES.map((key) => (
            <option key={key} value={key === 'all' ? '' : key}>
              {m.monitoring_select_state_count({
                state: key === 'all' ? m.monitoring_select_all_states() : CARD_META[key].label,
                count:
                  key === 'all'
                    ? all.length
                    : all.filter((r) => r.event.reviewStatus === key).length,
              })}
            </option>
          ))}
        </Select>
      </DayBar>
      {failed ? (
        <div className="px-4 py-2">
          <Problem error={failed} />
        </div>
      ) : null}
      {!data ? (
        error ? null : (
          <Skeletons n={4} className={ROW_SKELETON} />
        )
      ) : rows.length ? (
        <ol className="py-2">
          {rows.map((r) => (
            <Beat
              key={r.event.id}
              at={r.event.occurredAt}
              dot="event"
              active={r.event.id === picked}
              onClick={() => onEvent(r.event.id)}
              title={eventName(r.event.type)}
              line={eventLine(r.event, people)}
              aside={
                <Badge tone={CARD_META[r.event.reviewStatus].tone}>
                  {CARD_META[r.event.reviewStatus].label}
                </Badge>
              }
            />
          ))}
        </ol>
      ) : (
        <EmptyState icon={<ClipStack />} title={m.monitoring_empty_no_events_day()} />
      )}
    </>
  );
}

export function EventsTable({ unit, when, picked, onEvent }: EventsProps) {
  const { data, error } = useEvents(unit, when);
  const rows = useMemo(() => (data ?? []).map((r) => ({ ...r, id: r.event.id })), [data]);
  const { shown, offered, chosen, choose } = useShownColumns(
    'fs.events.columns',
    EVENT_COLUMNS,
    EVENT_DEFAULTS,
    hasCamera(unit) ? [] : ['footage'],
  );
  return (
    <>
      <DayBar when={when} unit={unit} metric="events" />
      {error ? (
        <div className="px-4 py-2">
          <Problem error={error} />
        </div>
      ) : null}
      <DataTable
        rows={rows}
        chooser={<ColumnPicker columns={offered} chosen={chosen} onChoose={choose} />}
        loading={!data && !error}
        columns={shown}
        active={picked}
        onRowClick={(r) => onEvent(r.event.id)}
        empty={
          error ? undefined : (
            <EmptyState icon={<ClipStack />} title={m.monitoring_empty_no_events_period()} />
          )
        }
      />
    </>
  );
}

type EventLine = EventRow & { id: string };
const EVENT_DEFAULTS = ['what', 'state'];
const EVENT_COLUMNS: Column<EventLine>[] = [
  timeColumn((r) => r.event.occurredAt),
  { key: 'what', header: m.common_term_type(), cell: (r) => eventName(r.event.type) },
  {
    key: 'state',
    header: m.common_term_status(),
    cell: (r) => (
      <Badge tone={CARD_META[r.event.reviewStatus].tone}>
        {CARD_META[r.event.reviewStatus].label}
      </Badge>
    ),
  },
  {
    key: 'place',
    header: m.common_term_address(),
    className: 'max-w-48 truncate text-muted-foreground',
    cell: (r) => r.event.address ?? '—',
  },
  {
    key: 'speed',
    header: m.common_term_speed(),
    label: m.common_term_speed(),
    align: 'right',
    cell: (r) => speed(r.event.position.speed),
  },
  {
    key: 'footage',
    header: m.common_term_footage(),
    cell: (r) => (r.clipId ? m.common_term_clip() : '—'),
  },
];
