// The board: one lane per review state, and a card you drag between them or move with the arrows.
// A card is a link, so the keyboard and a middle click reach the event the same way.

import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { can } from '@/access';
import {
  api,
  type BoardCounts,
  type CardStatus,
  type EventPage,
  type EventRow,
  type Me,
  type People,
  useLoad,
  useSend,
} from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Assignee } from '@/components/domain/event/assignee';
import { IssueCard, IssueSkeletons } from '@/components/domain/IssueCard';
import { MessageSquare } from '@/components/icons';
import { useGo } from '@/components/nav';
import { Problem, RetryProblem } from '@/components/ui/notice';
import { CARD_ORDER } from '@/domain/cardOrder';
import { CARD_META, eventName } from '@/domain/meta';
import { cn } from '@/lib/cn';
import { useStepKeys } from '@/lib/keys';
import { m } from '@/paraglide/messages.js';
import { ghostStyle, useCardDrag } from './drag';
import { LaneHeading } from './LaneHeading';
import { ScrollFade } from './ScrollFade';

/** The cards in one state, newest first. 60 is the cap the board shows before it asks for a filter. */
function useColumn(query: URLSearchParams, status: CardStatus) {
  const path = new URLSearchParams(query);
  path.set('review', status);
  path.set('pageSize', '60');
  return useLoad<EventPage>(`/events?${path}`, POLL_MS.slow);
}

/** A card moved here before the server has said so: drawn in its new lane until a reload agrees. */
type Moved = { row: EventRow; from: CardStatus; to: CardStatus };

const newest = (a: EventRow, b: EventRow) => b.event.occurredAt.localeCompare(a.event.occurredAt);
const cardId = (id: string) => `board-card-${id}`;

export function Board({
  me,
  query,
  counts,
  people,
  onMoved,
  open,
  openHref,
}: {
  me: Me;
  query: URLSearchParams;
  counts: BoardCounts | null;
  people: People | null;
  onMoved: () => void;
  /** The event open beside the board, its card marked. */
  open: string | null;
  /** Where a card leads: this page with the event open beside the board. */
  openHref: (id: string) => string;
}) {
  const [moved, setMoved] = useState<Record<string, Moved>>({});
  const [said, setSaid] = useState('');
  const [focus, setFocus] = useState<{ id: string } | null>(null);
  const { send, error } = useSend();
  const mayWrite = can(me, 'card.write');
  const board = useRef<HTMLDivElement>(null);
  const hint = useId();

  // One load per column: a column is the question "what is in this state", and that is one request.
  // Written out rather than mapped, because React needs the same hooks in the same order on every
  // render — a map over CARD_ORDER happens to give that, but nothing in the code says it must.
  const loads: Record<CardStatus, ReturnType<typeof useColumn>> = {
    new: useColumn(query, 'new'),
    in_review: useColumn(query, 'in_review'),
    action_needed: useColumn(query, 'action_needed'),
    done: useColumn(query, 'done'),
  };
  const has = (status: CardStatus, id: string) =>
    loads[status].data?.events.some((r) => r.event.id === id) ?? false;
  const loadError = CARD_ORDER.map((status) => loads[status].error).find(Boolean) ?? null;
  const queryKey = query.toString();
  const lastQuery = useRef(queryKey);
  useEffect(() => {
    if (lastQuery.current === queryKey) return;
    lastQuery.current = queryKey;
    setMoved((all) => (Object.keys(all).length === 0 ? all : {}));
  }, [queryKey]);

  // A move is forgotten once a reload has taken the card out of the lane it left and into its new one.
  const settled = Object.values(moved).filter(
    (x) => !has(x.from, x.row.event.id) && has(x.to, x.row.event.id),
  );
  useEffect(() => {
    if (settled.length === 0) return;
    setMoved((all) => {
      const next = { ...all };
      for (const x of settled) if (next[x.row.event.id] === x) delete next[x.row.event.id];
      return next;
    });
  });

  function lane(status: CardStatus) {
    const loaded = loads[status].data;
    if (!loaded) return null;
    const kept = loaded.events.filter((r) => (moved[r.event.id]?.to ?? status) === status);
    const added = Object.values(moved)
      .filter((x) => x.to === status && !kept.some((r) => r.event.id === x.row.event.id))
      .map((x) => x.row);
    return {
      rows: [...kept, ...added].sort(newest),
      total: loaded.total + added.length - (loaded.events.length - kept.length),
      more: loaded.total - loaded.events.length,
    };
  }
  const lanes = CARD_ORDER.map((status) => ({ status, lane: lane(status) }));
  const statusOf = (id: string) =>
    lanes.find(({ lane }) => lane?.rows.some((r) => r.event.id === id))?.status;
  const rowOf = (id: string) =>
    lanes.flatMap(({ lane }) => lane?.rows ?? []).find((r) => r.event.id === id);

  const reloadAll = () => {
    onMoved();
    for (const status of CARD_ORDER) loads[status].reload();
  };

  /** Moves the card; `undoable` offers the way back to the lane it left in the receipt. */
  async function move(id: string, to: CardStatus, undoable = true) {
    const row = rowOf(id);
    const from = statusOf(id);
    if (!row || !from || from === to) return;
    const before = moved[id];
    setMoved((all) => ({ ...all, [id]: { row, from, to } }));
    const text = m.events_text_card_moved({
      title: eventName(row.event.type, row.event.detail),
      state: CARD_META[to].label,
    });
    setSaid(text);
    const done = await send(
      () => api.post(`/events/${id}/review`, { status: to }),
      undoable ? text : undefined,
      // Through the ref, so Undo reads the lanes of its own moment, with the card in its new lane.
      () => void latest.current(id, from, false),
    );
    if (done === undefined)
      setMoved((all) => {
        const next = { ...all };
        if (before) next[id] = before;
        else delete next[id];
        return next;
      });
    reloadAll();
  }

  const go = useGo();
  useStepKeys(
    lanes.flatMap(({ lane }) => lane?.rows.map((r) => r.event.id) ?? []),
    open,
    (id) => void go(openHref(id)),
  );

  const latest = useRef(move);
  latest.current = move;

  const { drag, start } = useCardDrag(board, (id, to) => void move(id, to));

  // The arrows carry the focused card to the next lane, and focus goes with it.
  function arrows(e: KeyboardEvent, id: string, status: CardStatus) {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    const to = CARD_ORDER[CARD_ORDER.indexOf(status) + step];
    if (!step || !to) return;
    e.preventDefault();
    void move(id, to);
    setFocus({ id });
  }
  useEffect(() => {
    if (focus) document.getElementById(cardId(focus.id))?.focus();
  }, [focus]);

  const card = (row: EventRow, status: CardStatus | null) => (
    <EventCard
      key={row.event.id}
      row={row}
      people={people}
      href={openHref(row.event.id)}
      selected={open === row.event.id}
      mayWrite={mayWrite}
      onChanged={reloadAll}
      onPointerDown={mayWrite && status ? (e) => start(e, row.event.id, status) : undefined}
      titleProps={
        mayWrite && status
          ? {
              id: cardId(row.event.id),
              'aria-roledescription': m.events_term_movable_task(),
              'aria-describedby': hint,
              onKeyDown: (e) => arrows(e, row.event.id, status),
            }
          : undefined
      }
    />
  );
  const dragged = drag ? rowOf(drag.id) : undefined;

  return (
    <>
      <Problem error={error ?? loadError} />
      <span id={hint} className="sr-only">
        {m.events_text_card_hint()}
      </span>
      <span aria-live="polite" className="sr-only">
        {said}
      </span>
      {/* Lanes keep a readable width and scroll sideways when the room is short; the fade says so. */}
      <ScrollFade>
        <div
          ref={board}
          className={cn(
            'grid auto-cols-[minmax(260px,1fr)] grid-flow-col items-start gap-3 pb-2',
            drag && 'select-none **:cursor-grabbing!',
          )}
        >
          {lanes.map(({ status, lane }) => {
            const rows = lane?.rows.filter((r) => r.event.id !== drag?.id) ?? [];
            // The placeholder sits where the card will land: a lane is in time order, not by hand.
            const slot =
              dragged && drag?.over === status
                ? rows.filter((r) => newest(r, dragged) < 0).length
                : -1;
            const gap = drag && slot >= 0 && (
              <div
                key="slot"
                style={{ height: drag.h }}
                className="rounded-xl border-2 border-border border-dashed bg-background/60"
              />
            );
            return (
              <section
                key={status}
                data-lane={status}
                aria-label={CARD_META[status].label}
                className="flex min-w-0 flex-col rounded-2xl bg-subtle p-2"
              >
                <LaneHeading
                  status={status}
                  count={lane?.total ?? counts?.[status] ?? 0}
                  className="h-row ps-2 pe-1"
                />
                <div className="mt-1 flex flex-col gap-2.5">
                  {!lane ? (
                    loads[status].error ? (
                      <RetryProblem error={loads[status].error} onRetry={loads[status].reload} />
                    ) : loads[status].loading ? (
                      <IssueSkeletons n={3} />
                    ) : null
                  ) : rows.length === 0 && !gap ? (
                    <p className="py-6 text-center text-label text-muted-foreground">
                      {m.events_empty_nothing_here()}
                    </p>
                  ) : (
                    [
                      ...rows.slice(0, slot < 0 ? rows.length : slot).map((r) => card(r, status)),
                      gap,
                      ...(slot < 0 ? [] : rows.slice(slot).map((r) => card(r, status))),
                    ]
                  )}
                  {lane && lane.more > 0 ? (
                    <p className="pb-1 text-center text-caption text-muted-foreground">
                      {m.common_text_more({ count: lane.more })}
                    </p>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      </ScrollFade>
      {drag && dragged
        ? createPortal(
            <div
              aria-hidden
              className="pointer-events-none fixed top-0 left-0 z-50 rounded-xl shadow-pop"
              style={{ ...ghostStyle(drag, ' rotate(3deg)'), height: undefined }}
            >
              {card(dragged, null)}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/**
 * One event as an issue on the board: what happened, on which unit, when, and who has it.
 * The card opens the event; the unit and the assignee are their own targets on top of it.
 */
export function EventCard({
  row,
  people,
  href,
  mayWrite,
  onChanged,
  onPointerDown,
  titleProps,
  selected = false,
}: {
  row: EventRow;
  people: People | null;
  href: string;
  mayWrite: boolean;
  onChanged: () => void;
  onPointerDown?: Parameters<typeof IssueCard>[0]['onPointerDown'];
  titleProps?: Parameters<typeof IssueCard>[0]['titleProps'];
  selected?: boolean;
}) {
  const event = row.event;
  return (
    <IssueCard
      board
      unit={{ name: row.vehicleName ?? event.ident, id: event.vehicleId }}
      at={event.occurredAt}
      corner={<Assignee event={event} people={people} mayWrite={mayWrite} onChanged={onChanged} />}
      title={eventName(event.type, event.detail)}
      href={href}
      footer={event.address ? <span className="truncate">{event.address}</span> : null}
      end={
        event.comments > 0 ? (
          <span className="inline-flex items-center gap-1" title={m.common_term_comments()}>
            <MessageSquare className="size-3.5" /> {event.comments}
          </span>
        ) : null
      }
      onPointerDown={onPointerDown}
      selected={selected}
      titleProps={titleProps}
    />
  );
}
