import { useMemo, useState } from 'react';
import { type EventPage, type EventRow, type People, type Unit, useLoad } from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { timeColumn } from '@/components/domain/columns';
import { Beat, eventLine } from '@/components/domain/modules/feed.js';
import { DayBar } from '@/components/domain/modules/parts.js';
import { ClipStack } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { Select } from '@/components/ui/field';
import { type Column, ColumnPicker, DataTable, useShownColumns } from '@/components/ui/table';
import { CARD_META } from '@/domain/meta';
import type { When } from '@/domain/period';
import { label } from '@/format';
import { m } from '@/paraglide/messages.js';

const STATES = ['all', 'new', 'in_review', 'action_needed', 'done'] as const;

type EventsProps = {
  unit: Unit;
  when: When;
  picked: string | null;
  onEvent: (id: string) => void;
};

/** Both views of the day read the same page, so they share one cache entry. */
const useEvents = (unit: Unit, when: When) =>
  useLoad<EventPage>(
    `/events?unit=${unit.id}&from=${when.period.from}&to=${when.period.to}&pageSize=${PAGE_SIZE.period}`,
    POLL_MS.slow,
  );

export function EventsModule({ unit, when, picked, onEvent }: EventsProps) {
  const { data } = useEvents(unit, when);
  const { data: people } = useLoad<People>('/users');
  const [state, setState] = useState<(typeof STATES)[number]>('all');
  const all = [...(data?.events ?? [])].sort((a, b) =>
    a.event.occurredAt.localeCompare(b.event.occurredAt),
  );
  const rows = state === 'all' ? all : all.filter((r) => r.event.reviewStatus === state);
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
      {!data ? (
        <Skeletons n={4} className={ROW_SKELETON} />
      ) : rows.length ? (
        <ol className="py-2">
          {rows.map((r) => (
            <Beat
              key={r.event.id}
              at={r.event.occurredAt}
              dot="event"
              active={r.event.id === picked}
              onClick={() => onEvent(r.event.id)}
              title={label(r.event.type)}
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
      {data && data.total > all.length ? (
        <p className="border-t border-border px-4 py-2 text-label text-muted-foreground">
          {m.monitoring_text_newest_of({ count: all.length, total: data.total })}
        </p>
      ) : null}
    </>
  );
}

export function EventsTable({ unit, when, picked, onEvent }: EventsProps) {
  const { data } = useEvents(unit, when);
  const rows = useMemo(() => (data?.events ?? []).map((r) => ({ ...r, id: r.event.id })), [data]);
  const { shown, chosen, choose } = useShownColumns(
    'fs.events.columns',
    EVENT_COLUMNS,
    EVENT_DEFAULTS,
  );
  return (
    <>
      <DayBar when={when} unit={unit} metric="events" />
      <DataTable
        dense
        rows={rows}
        chooser={<ColumnPicker columns={EVENT_COLUMNS} chosen={chosen} onChoose={choose} />}
        loading={!data}
        columns={shown}
        active={picked}
        onRowClick={(r) => onEvent(r.event.id)}
        empty={<EmptyState icon={<ClipStack />} title={m.monitoring_empty_no_events_period()} />}
      />
      {data && data.total > rows.length ? (
        <p className="border-t border-border px-4 py-2 text-label text-muted-foreground">
          {m.monitoring_text_newest_of({ count: rows.length, total: data.total })}
        </p>
      ) : null}
    </>
  );
}

type EventLine = EventRow & { id: string };
const EVENT_DEFAULTS = ['what', 'state'];
const EVENT_COLUMNS: Column<EventLine>[] = [
  timeColumn((r) => r.event.occurredAt),
  { key: 'what', header: m.common_term_type(), cell: (r) => label(r.event.type) },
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
    cell: (r) => (r.event.position.speed === null ? '—' : Math.round(r.event.position.speed)),
  },
  {
    key: 'footage',
    header: m.common_term_footage(),
    cell: (r) => (r.clipId ? m.common_term_clip() : '—'),
  },
];
