// Tasks as a list: one group per review state, in the board's order, each paging on its own.
// A row is a link stretched over the whole row; the assignee sits above it as its own target.

import { useId } from 'react';
import { can } from '@/access';
import {
  type BoardCounts,
  type CardStatus,
  type EventRow,
  type Me,
  type People,
  useInfinite,
} from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Assignee } from '@/components/domain/event/assignee';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { ClipStack, MessageSquare } from '@/components/icons';
import { Link, useGo } from '@/components/nav';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, Skeletons } from '@/components/ui/feedback';
import { Problem, RetryProblem } from '@/components/ui/notice';
import { CARD_ORDER } from '@/domain/cardOrder';
import { eventName } from '@/domain/meta';
import { at, clock, dayShort } from '@/format';
import { cn } from '@/lib/cn';
import { useStepKeys } from '@/lib/keys';
import { useUrlFilters } from '@/lib/useUrlFilters';
import { m } from '@/paraglide/messages.js';
import { LaneHeading } from './LaneHeading';

/** One state's rows, newest first; `null` asks for nothing, for a state the filter leaves out. */
function useGroup(query: URLSearchParams, status: CardStatus, shown: boolean) {
  const path = new URLSearchParams(query);
  path.set('review', status);
  path.set('pageSize', '25');
  return useInfinite<EventRow>(shown ? `/events?${path}` : null, 'events', POLL_MS.slow, 'events');
}
type Group = ReturnType<typeof useGroup>;

// Narrow: the name and the assignee. Wider: the unit and the time join. Widest: everything.
const COLUMNS =
  'grid-cols-[minmax(0,1fr)_auto] @lg:grid-cols-[minmax(0,1fr)_8rem_7rem_1.5rem] @3xl:grid-cols-[minmax(0,1fr)_8rem_minmax(0,2fr)_7rem_2.5rem_1.5rem]';

export function Listing({
  me,
  query,
  counts,
  people,
  onChanged,
  open,
  openHref,
}: {
  me: Me;
  query: URLSearchParams;
  counts: BoardCounts | null;
  people: People | null;
  /** An assignee changed here: whatever counts tasks elsewhere asks again. */
  onChanged: () => void;
  /** The event open beside the list, its row marked. */
  open: string | null;
  /** Where a row leads: this page with the event open beside the list. */
  openHref: (id: string) => string;
}) {
  const { params, setMany } = useUrlFilters();
  const asked = params.get('review');
  const only = CARD_ORDER.find((s) => s === asked);
  const mayWrite = can(me, 'card.write');

  // Written out rather than mapped over CARD_ORDER, for the reason the board gives for its lanes.
  const groups: Record<CardStatus, Group> = {
    new: useGroup(query, 'new', !only || only === 'new'),
    in_review: useGroup(query, 'in_review', !only || only === 'in_review'),
    action_needed: useGroup(query, 'action_needed', !only || only === 'action_needed'),
    done: useGroup(query, 'done', !only || only === 'done'),
  };
  const states = only ? [only] : CARD_ORDER;
  const error = states.map((s) => groups[s].error).find(Boolean) ?? null;
  const none = states.every((s) => groups[s].items?.length === 0);
  const narrowed = !!only || [...query.keys()].length > 0;
  const go = useGo();
  useStepKeys(
    states.flatMap((s) => groups[s].items?.map((r) => r.event.id) ?? []),
    open,
    (id) => void go(openHref(id)),
  );

  return (
    <div className="@container">
      <Problem error={error} />
      {none ? (
        <EmptyState
          framed
          icon={<ClipStack />}
          title={narrowed ? m.common_empty_nothing_matches() : m.events_empty_queue()}
          text={narrowed ? m.common_text_nothing_matches() : m.events_text_queue()}
          action={
            narrowed ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setMany({ type: null, unit: null, assignee: null, review: null })}
              >
                {m.common_button_clear_filters()}
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="flex flex-col gap-3 pb-3">
          {states.map((status) => (
            <GroupList
              key={status}
              status={status}
              group={groups[status]}
              fallback={counts?.[status] ?? 0}
              people={people}
              mayWrite={mayWrite}
              onChanged={() => {
                groups[status].reload();
                onChanged();
              }}
              open={open}
              openHref={openHref}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function GroupList({
  status,
  group,
  fallback,
  people,
  mayWrite,
  onChanged,
  open,
  openHref,
}: {
  status: CardStatus;
  group: Group;
  fallback: number;
  people: People | null;
  mayWrite: boolean;
  onChanged: () => void;
  open: string | null;
  openHref: (id: string) => string;
}) {
  const id = useId();
  const { items, total, error, more, reload } = group;
  const left = items ? total - items.length : 0;
  return (
    <Card className="overflow-hidden">
      <section aria-labelledby={id}>
        <LaneHeading
          id={id}
          status={status}
          count={items ? total : fallback}
          className="h-head border-border border-b px-4"
        />
        {!items ? (
          error ? (
            <RetryProblem error={error} onRetry={reload} />
          ) : (
            <div className="flex flex-col gap-2 p-4">
              <Skeletons n={3} className="h-5" />
            </div>
          )
        ) : items.length === 0 ? (
          <p className="px-4 py-3 text-label text-muted-foreground">
            {m.events_empty_nothing_here()}
          </p>
        ) : (
          <ul>
            {items.map((row) => (
              <Line
                key={row.event.id}
                row={row}
                people={people}
                mayWrite={mayWrite}
                onChanged={onChanged}
                selected={open === row.event.id}
                href={openHref(row.event.id)}
              />
            ))}
          </ul>
        )}
        {left > 0 ? (
          <div className="border-border border-t px-2 py-1">
            <Button variant="ghost" size="sm" onClick={more}>
              {m.common_text_more({ count: left })}
            </Button>
          </div>
        ) : null}
      </section>
    </Card>
  );
}

function Line({
  row,
  people,
  mayWrite,
  onChanged,
  selected,
  href,
}: {
  row: EventRow;
  people: People | null;
  mayWrite: boolean;
  onChanged: () => void;
  selected: boolean;
  href: string;
}) {
  const event = row.event;
  const title = eventName(event.type, event.detail);
  const wide = 'hidden @3xl:block';
  return (
    <li
      className={cn(
        'relative grid h-row items-center gap-x-4 border-border border-b px-4 transition-colors last:border-b-0 hover:bg-muted has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring',
        COLUMNS,
        selected && 'bg-accent/10',
      )}
    >
      {/* The row's one link, stretched over it by its ::after: the row opens from anywhere. */}
      <Link
        to={href}
        title={title}
        aria-current={selected || undefined}
        className="min-w-0 truncate font-medium text-body after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
      >
        {title}
      </Link>
      <span className="hidden min-w-0 items-center gap-1.5 text-body @lg:flex">
        <UnitVehicle id={event.vehicleId} size={16} />
        <span className="truncate">{row.vehicleName ?? event.ident}</span>
      </span>
      <span className={cn(wide, 'min-w-0 truncate text-label text-muted-foreground')}>
        {event.address}
      </span>
      <span
        className="tabular-nums hidden text-label text-muted-foreground @lg:block"
        title={at(event.occurredAt)}
      >
        {`${dayShort(event.occurredAt)}, ${clock(event.occurredAt)}`}
      </span>
      <span className={cn(wide, 'text-label text-muted-foreground')}>
        {event.comments > 0 ? (
          <span className="inline-flex items-center gap-1" title={m.common_term_comments()}>
            <MessageSquare className="size-3.5" /> {event.comments}
          </span>
        ) : null}
      </span>
      <span className="relative z-10 flex size-6 items-center justify-center justify-self-end">
        <Assignee event={event} people={people} mayWrite={mayWrite} onChanged={onChanged} />
      </span>
    </li>
  );
}
