// A day of the fleet, one lane per unit: when each one drove, where it stood with the engine on,
// where it was parked, and the events it filed along the way, each one a click from its card.

import { useEffect, useRef, useState } from 'react';
import type { EventPage, ReportResult, Units } from '@/api';
import { useLoad } from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { Link } from '@/components/nav';
import { Dot } from '@/components/ui/badge';
import { buttonStyles } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { eventName, levelMeta } from '@/domain/meta';
import { MINUTE_MS } from '@/domain/time';
import { clock, dayShort, speed } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { type Lane, lanesOf, windowOf } from './lanes-model';
import { Nothing } from './parts';

type Card = EventPage['events'][number];

/// Fixed meanings rather than the card's hue: driving and standing are read across dashboards.
const INK = {
  trip: 'var(--chart-1)',
  idle: 'var(--warning)',
  parked: 'color-mix(in oklch, var(--muted-foreground) 22%, transparent)',
};
/// The levels below high share one grey: the lane is for spotting what needs looking at.
const DOT: Record<string, string> = {
  danger: 'var(--danger)',
  warning: 'var(--warning)',
};
const dotOf = (severity: number) => DOT[levelMeta(severity).tone] ?? 'var(--muted-foreground)';
const iso = (ms: number) => new Date(ms).toISOString();
const FUTURE =
  'repeating-linear-gradient(45deg, color-mix(in oklch, var(--muted-foreground) 14%, transparent) 0 1px, transparent 1px 6px)';

/** Driving time as hours and zero-padded minutes, the way the column lines up. */
const driven = (ms: number) => {
  const minutes = Math.round(ms / MINUTE_MS);
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} m`;
};

export function Lanes({ result }: { result: ReportResult }) {
  const lanes = lanesOf(result);
  const now = Date.now();
  const frame = lanes ? windowOf(lanes, now) : null;
  const { data: fleet, error: fleetError } = useLoad<Units>('/vehicles', POLL_MS.slow, 'units');
  const { data: page, error: pageError } = useLoad<EventPage>(
    frame
      ? `/events?from=${iso(frame.start)}&to=${iso(frame.end)}&pageSize=${PAGE_SIZE.strip}`
      : null,
    POLL_MS.slow,
    'events',
  );
  const [picked, setPicked] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // A card picked in the old window belongs to that stretch of time, not the next one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on the window only
  useEffect(() => {
    setPicked(null);
  }, [frame?.start, frame?.end]);
  useEffect(() => {
    if (!picked) return;
    const away = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('[data-lane-pop]')) setPicked(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPicked(null);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [picked]);

  if (!lanes || !frame) return <Nothing note={m.dashboards_empty_no_spans()} />;
  const { start, end, marks, daily } = frame;
  const width = end - start;
  const at = (ms: number) => `${((Math.min(Math.max(ms, start), end) - start) / width) * 100}%`;
  const wide = (from: number, to: number) =>
    `${(Math.max(0, Math.min(to, end) - Math.max(from, start)) / width) * 100}%`;
  const live = now > start && now < end;
  const byName = new Map((fleet?.vehicles ?? []).map((one) => [one.name, one]));
  const events = new Map<string, Card[]>();
  for (const card of page?.events ?? []) {
    const name = card.vehicleName ?? '';
    const shown = Date.parse(card.event.occurredAt);
    if (!name || shown < start || shown > end) continue;
    events.set(name, [...(events.get(name) ?? []), card]);
  }
  const mark = (ms: number) => (daily ? dayShort(iso(ms)) : clock(iso(ms)).slice(0, 2));

  return (
    <div ref={box} className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="grid min-w-[36rem] grid-cols-[minmax(8rem,12.5rem)_1fr_5.75rem] text-label">
          <div className="sticky top-0 z-10 contents [&>*]:sticky [&>*]:top-0 [&>*]:z-10 [&>*]:border-b [&>*]:border-border [&>*]:bg-card">
            <span className="py-2 pr-3 text-caption text-muted-foreground">
              {m.common_term_unit()}
            </span>
            <div className="relative h-full text-caption text-muted-foreground tabular-nums">
              {marks.map((ms) => (
                <span
                  key={ms}
                  className="absolute top-2 -translate-x-1/2 first:translate-x-0"
                  style={{ left: at(ms) }}
                >
                  {mark(ms)}
                </span>
              ))}
              {live ? (
                <span
                  className="absolute top-1.5 -translate-x-1/2 rounded-sm bg-foreground px-1 text-micro leading-4 font-semibold text-background"
                  style={{ left: at(now) }}
                >
                  {clock(iso(now))}
                </span>
              ) : null}
            </div>
            <span className="py-2 text-right text-caption text-muted-foreground">
              {m.dashboards_table_driving()}
            </span>
          </div>
          {lanes.map((lane, index) => (
            <Row
              key={lane.unit}
              lane={lane}
              plate={byName.get(lane.unit)?.plate}
              offline={byName.get(lane.unit)?.status === 'offline'}
              cards={events.get(lane.unit) ?? []}
              marks={marks}
              at={at}
              wide={wide}
              now={live ? now : null}
              end={end}
              start={start}
              picked={picked}
              onPick={setPicked}
              above={index > 2 && index >= lanes.length - 3}
            />
          ))}
        </div>
      </div>
      <Problem error={fleetError ?? pageError} />
      <Legend />
    </div>
  );
}

function Row({
  lane,
  plate,
  offline,
  cards,
  marks,
  at,
  wide,
  now,
  start,
  end,
  picked,
  onPick,
  above,
}: {
  lane: Lane;
  plate: string | undefined;
  offline: boolean;
  cards: Card[];
  marks: number[];
  at: (ms: number) => string;
  wide: (from: number, to: number) => string;
  now: number | null;
  start: number;
  end: number;
  picked: string | null;
  onPick: (id: string | null) => void;
  above: boolean;
}) {
  const open = cards.find((one) => one.event.id === picked);
  const until = now ?? end;
  return (
    <div className="contents [&>*]:border-b [&>*]:border-border/60">
      <div className="flex h-row min-w-0 items-center gap-2 pr-3">
        <Dot tone={offline ? 'neutral' : 'success'} className="size-2 shrink-0" />
        <span className="truncate font-semibold" title={lane.unit}>
          {lane.unit}
        </span>
        {plate ? (
          <span className="truncate text-caption text-muted-foreground">{plate}</span>
        ) : null}
        {cards.length > 0 ? (
          <span className="ml-auto shrink-0 text-caption font-semibold text-danger tabular-nums">
            {m.dashboards_text_lane_events({ count: cards.length })}
          </span>
        ) : null}
      </div>
      <div className="relative h-row">
        {marks.map((ms) => (
          <span
            key={ms}
            className="absolute inset-y-0 w-px bg-border/50"
            style={{ left: at(ms) }}
          />
        ))}
        {lane.parked(start, until).map(([from, to]) => (
          <span
            key={`p${from}`}
            className="absolute top-1/2 -translate-y-1/2 h-3.5 rounded-(--radius-inner)"
            style={{ left: at(from), width: wide(from, to), background: INK.parked }}
          />
        ))}
        {lane.spans.map((span) => {
          if (span.to <= start || span.from >= until) return null;
          const from = Math.max(span.from, start);
          const to = Math.min(span.to, until);
          return (
            <span
              key={`${span.from}${span.kind}`}
              className="absolute top-1/2 -translate-y-1/2 h-3.5 min-w-0.5 rounded-[3px]"
              style={{
                left: at(from),
                width: `max(2px, ${wide(from, to)})`,
                background: span.kind === 'idle' ? INK.idle : INK.trip,
              }}
              title={`${lane.unit} · ${span.kind === 'idle' ? m.dashboards_term_engine_on_standing() : m.dashboards_table_driving()} · ${clock(iso(span.from))}–${clock(iso(span.to))}`}
            />
          );
        })}
        {now !== null ? (
          <>
            <span
              className="absolute inset-y-0 right-0"
              style={{ left: at(now), background: FUTURE }}
            />
            <span className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: at(now) }} />
          </>
        ) : null}
        {cards.map((card) => {
          const on = card.event.id === picked;
          return (
            <button
              key={card.event.id}
              type="button"
              data-lane-pop
              aria-label={`${eventName(card.event.type, card.event.detail)} ${clock(card.event.occurredAt)}`}
              onClick={() => onPick(on ? null : card.event.id)}
              className={cn(
                'absolute top-1/2 z-1 -translate-1/2 rounded-full ring-2 ring-card transition-[width,height]',
                on ? 'size-3.5' : 'size-2.5 hover:size-3',
              )}
              style={{
                left: at(Date.parse(card.event.occurredAt)),
                background: dotOf(card.event.severity),
              }}
            />
          );
        })}
        {open ? (
          <Pop
            card={open}
            unit={lane.unit}
            left={at(Date.parse(open.event.occurredAt))}
            above={above}
          />
        ) : null}
      </div>
      <span className="flex h-row items-center justify-end text-right font-medium tabular-nums">
        {driven(lane.driving)}
      </span>
    </div>
  );
}

function Pop({
  card,
  unit,
  left,
  above,
}: {
  card: Card;
  unit: string;
  left: string;
  above: boolean;
}) {
  const { event } = card;
  const line = [
    clock(event.occurredAt),
    event.address,
    event.position.speed ? speed(event.position.speed) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div
      data-lane-pop
      role="dialog"
      className={cn(
        'absolute z-20 w-72 -translate-x-1/2 rounded-lg border border-border bg-card p-3 shadow-lg',
        above ? 'bottom-full mb-1' : 'top-full mt-1',
      )}
      style={{ left: `clamp(9rem, ${left}, calc(100% - 9rem))` }}
    >
      <p className="font-semibold">
        {unit} · {eventName(event.type, event.detail)}
      </p>
      <p className="mt-0.5 text-caption text-muted-foreground">{line}</p>
      <Link to={`/events/${event.id}`} className={buttonStyles('accent', 'sm', 'mt-2.5')}>
        {m.dashboards_button_open_event()}
      </Link>
    </div>
  );
}

function Legend() {
  const item = (key: string, swatch: string, label: string, round = false) => (
    <li key={key} className="flex items-center gap-1.5">
      <span
        className={cn(round ? 'size-2.5 rounded-full' : 'h-2.5 w-4 rounded-(--radius-inner)')}
        style={{ background: swatch }}
      />
      {label}
    </li>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-2.5 text-caption text-muted-foreground">
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {item('trip', INK.trip, m.dashboards_table_driving())}
        {item('idle', INK.idle, m.dashboards_term_engine_on_standing())}
        {item('parked', INK.parked, m.common_badge_parked())}
        {item('critical', DOT.danger ?? '', m.labels_badge_level_critical(), true)}
        {item('high', DOT.warning ?? '', m.labels_badge_level_high(), true)}
        {item('lower', 'var(--muted-foreground)', m.dashboards_term_lower_levels(), true)}
      </ul>
      <span className="ml-auto">{m.dashboards_tip_click_event()}</span>
    </div>
  );
}
