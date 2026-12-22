import * as Popover from '@radix-ui/react-popover';
import { useState } from 'react';
import type { SensorSeries } from '@/api';
import { TONES } from '@/charts/tones';
import { PLOT_H, PLOT_W, TrendLanes } from '@/charts/trend';
import { drawn, type Nav } from '@/charts/zoom';
import { Plus } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/field';
import { useLayer } from '@/components/ui/field/shared';
import { MenuCheck } from '@/components/ui/menu';
import { TIP_ABOVE } from '@/components/ui/tip';
import { iso } from '@/domain/time';
import { clockExact, sensorUnit } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { lanesOf } from './lanes.js';
import { MARK_BG, MARK_STROKE, type Mark, type Picked, type Span } from './shared.js';

/**
 * Every picked sensor over the window, a lane each on one time axis, so a speed and a voltage can be
 * read for when they move together; each lane prints its value beside its line, at the play position
 * or under the pointer. A click moves the play position; with `nav` the window is zoomed and panned
 * on the lanes themselves.
 */
export function SensorPanel({
  series,
  picked,
  onPicked,
  window: span,
  clip,
  now,
  hover: held,
  onHover: setHeld,
  ticks,
  onSeek,
  nav,
  bare,
  untitled = false,
}: {
  series: SensorSeries;
  picked: Picked[];
  onPicked: (next: Picked[]) => void;
  window: Span;
  /** Where there is video: shaded, so it is plain which part of the window plays. */
  clip: Span | null;
  now: number | null;
  /** The pointed-at moment, when the caller shares it with a map; held here otherwise. */
  hover?: number | null;
  onHover?: (at: number | null) => void;
  /** The unit's events, drawn where they fall in the window. */
  ticks: Mark[];
  /** Without it a press only moves the cursor, for a chart with no play position. */
  onSeek?: (at: number) => void;
  nav?: Nav;
  /** Lanes alone, for a screen that picks them in a menu of its own instead. */
  bare?: boolean;
  /** No heading of its own, for a section whose heading carries the picker (`SensorAdd`). */
  untitled?: boolean;
}) {
  const [own, setOwn] = useState<number | null>(null);
  const hover = held === undefined ? own : held;
  const setHover = setHeld ?? setOwn;
  const all = series.points.map((p) => Date.parse(p.at));
  const points = series.points.slice(...drawn(all, span));
  const times = points.map((p) => Date.parse(p.at));
  // Empty only when nothing can be panned or zoomed to: a view between two readings still draws.
  const reach = nav?.whole ?? span;
  const none = !all.some((t) => t >= reach.from && t <= reach.to);
  const known = new Map(series.sensors.map((s) => [s.key, s]));
  const lines = picked.filter((p) => known.has(p.key));
  const at = hover ?? now ?? times.filter((t) => t <= span.to).pop() ?? span.from;
  const x = (t: number) => ((t - span.from) / (span.to - span.from)) * PLOT_W;
  // The current event last, so it is drawn over any other at the same moment.
  const marks = ticks
    .filter((k) => k.at >= span.from && k.at <= span.to)
    .sort((a, b) => Number(a.current ?? 0) - Number(b.current ?? 0));

  const add = <SensorAdd series={series} picked={picked} onPicked={onPicked} />;

  return (
    <div className={cn('space-y-2 rounded-lg bg-card', !untitled && 'p-3')}>
      {bare || untitled ? null : (
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-body font-semibold">{m.common_term_sensors()}</h3>
          {none || lines.length === 0 ? null : add}
        </div>
      )}
      {none ? (
        <p className="py-6 text-center text-label text-muted-foreground">
          {m.events_empty_no_messages_in_window()}
        </p>
      ) : lines.length === 0 ? (
        <EmptyState
          title={m.events_empty_no_sensors_picked()}
          action={bare || untitled ? undefined : add}
        />
      ) : (
        <TrendLanes
          label={m.events_tip_sensors_chart()}
          times={times}
          lines={lanesOf(series, lines, points)}
          span={span}
          at={at}
          hovering={hover !== null}
          onHover={setHover}
          onPress={onSeek}
          nav={nav}
          onRemove={(key) => onPicked(picked.filter((one) => one.key !== key))}
          above={
            marks.length > 0 ? (
              <div className="relative h-3">
                {marks.map((k) => (
                  <button
                    type="button"
                    key={`${k.at}-${k.label}`}
                    aria-label={`${k.label} · ${clockExact(iso(k.at))}`}
                    onClick={() => onSeek?.(k.at)}
                    className="group absolute top-1/2 grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                    style={{ left: `${(x(k.at) / PLOT_W) * 100}%` }}
                  >
                    <span aria-hidden="true" className={TIP_ABOVE}>
                      {k.label} · {clockExact(iso(k.at))}
                    </span>
                    <span
                      className={cn(
                        'rotate-45 rounded-none',
                        MARK_BG[k.tone ?? 'danger'],
                        k.current ? 'size-3' : 'size-2 opacity-70',
                      )}
                    />
                  </button>
                ))}
              </div>
            ) : null
          }
          over={
            now !== null && now >= span.from && now <= span.to ? (
              <line
                x1={x(now)}
                x2={x(now)}
                y1="0"
                y2={PLOT_H}
                className="stroke-foreground"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            ) : null
          }
        >
          {clip ? (
            <rect
              x={Math.max(0, x(clip.from))}
              width={Math.max(0, Math.min(PLOT_W, x(clip.to)) - Math.max(0, x(clip.from)))}
              y="0"
              height={PLOT_H}
              className="fill-accent/5"
            />
          ) : null}
          {marks.map((k) => (
            <line
              key={`${k.at}-${k.label}`}
              x1={x(k.at)}
              x2={x(k.at)}
              y1="0"
              y2={PLOT_H}
              className={MARK_STROKE[k.tone ?? 'danger']}
              strokeWidth={k.current ? 2 : 1}
              strokeDasharray={k.current ? undefined : '3 3'}
              strokeOpacity={k.current ? 0.9 : 0.6}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </TrendLanes>
      )}
    </div>
  );
}

/** The + Sensor picker over a series, for a heading the panel does not draw itself. */
export function SensorAdd({
  series,
  picked,
  onPicked,
}: {
  series: SensorSeries;
  picked: Picked[];
  onPicked: (next: Picked[]) => void;
}) {
  const known = new Set(series.sensors.map((s) => s.key));
  const here = picked.filter((p) => known.has(p.key));
  const free = TONES.map((_, slot) => slot).filter((slot) => !here.some((p) => p.slot === slot));
  return (
    <AddSensor
      sensors={series.sensors}
      picked={here.map((p) => p.key)}
      full={free.length === 0}
      onToggle={(key, on) =>
        onPicked(
          on ? [...picked, { key, slot: free[0] ?? 0 }] : picked.filter((one) => one.key !== key),
        )
      }
    />
  );
}

/** Every sensor with a check: a click puts it on the chart or takes it off, up to five on. */
function AddSensor({
  sensors,
  picked,
  full,
  onToggle,
}: {
  sensors: SensorSeries['sensors'];
  picked: string[];
  full: boolean;
  onToggle: (key: string, on: boolean) => void;
}) {
  const layer = useLayer();
  const [find, setFind] = useState('');
  const shown = sensors.filter((s) => s.label.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <Popover.Root onOpenChange={() => setFind('')}>
      <Popover.Trigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="-my-1 -mr-1 h-6 gap-1 px-1"
          disabled={sensors.length === 0}
        >
          <Plus className="size-3.5" /> {m.common_term_sensor()}
        </Button>
      </Popover.Trigger>
      <Popover.Portal container={layer}>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 flex max-h-80 w-56 flex-col rounded-md border border-border bg-card shadow-pop"
        >
          <div className="border-b border-border p-1.5">
            <SearchField
              autoFocus
              value={find}
              onChange={(e) => setFind(e.currentTarget.value)}
              placeholder={m.events_field_search_sensors()}
              aria-label={m.events_field_search_sensors()}
            />
          </div>
          <div className="min-h-0 overflow-y-auto p-1">
            {shown.length === 0 ? (
              <p className="px-2.5 pt-1.5 pb-1 text-label text-muted-foreground">
                {m.common_empty_nothing_matches()}
              </p>
            ) : null}
            {shown.map((s) => {
              const on = picked.includes(s.key);
              return (
                <MenuCheck
                  key={s.key}
                  checked={on}
                  disabled={!on && full}
                  onChange={(next) => onToggle(s.key, next)}
                  label={
                    <span
                      className="flex flex-1 items-center gap-2"
                      title={!on && full ? m.events_tip_five_at_a_time() : undefined}
                    >
                      {s.label}
                      {s.unit ? (
                        <span className="ml-auto text-caption text-muted-foreground">
                          {sensorUnit(s.unit)}
                        </span>
                      ) : null}
                    </span>
                  }
                />
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
