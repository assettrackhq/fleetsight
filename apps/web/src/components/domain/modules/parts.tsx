import type { ReactNode } from 'react';
import type { Trip, Unit } from '@/api';
import { type DayMetric, DayStrip } from '@/components/domain/DayStrip';
import { ChevronRight, Road, SquareParking, Watch } from '@/components/icons';
import { ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import type { When } from '@/domain/period';
import { todayYmd } from '@/domain/time';
import { span } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

export const dayHeading = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

/** The heading of a part of a pane: a day on the timeline, a group of facts in info. */
export const PART_HEAD = 'flex items-center gap-1 bg-muted px-4 py-1 text-label font-semibold';

/** The period every time-bound module opens with, so changing modules keeps the period. */
export function DayBar({
  when,
  unit,
  metric,
  onChange,
  children,
}: {
  when: When;
  unit: Unit;
  /** What the number under each day counts. */
  metric?: DayMetric;
  /** Said before the day changes, for a module that holds something picked inside it. */
  onChange?: () => void;
  children?: ReactNode;
}) {
  if (when.above && !children) return null;
  return (
    <div
      className={cn(
        'sticky top-0 z-10 border-b border-border bg-card/95 backdrop-blur-sm',
        when.above ? 'px-3 pb-2' : 'px-3 py-1.5',
      )}
    >
      {when.above ? null : (
        <DayStrip
          unitId={unit.id}
          ymd={when.ymd}
          metric={metric}
          size={when.strip ?? 4}
          arrows={false}
          dots
          onYmd={(next) => {
            onChange?.();
            when.setYmd(next);
          }}
        />
      )}
      {children}
    </div>
  );
}

/** One part of a module that gathers several, folded shut or open by its title. */
export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    // The summary must be the details' own child, or the browser adds a second, default one.
    <details open className="group/part">
      <summary className={cn(PART_HEAD, 'summary-reset select-none hover:bg-muted/70')}>
        <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-open/part:rotate-90" />
        {title}
      </summary>
      {children}
    </details>
  );
}

export function Loading({ n }: { n: number }) {
  return (
    <div>
      <Skeletons n={n} className={ROW_SKELETON} />
    </div>
  );
}

/** How far and how long a day's trips drove, and how long the unit parked between them. */
export function daySums(trips: Trip[]) {
  const driving = trips.reduce((ms, t) => ms + Date.parse(t.end) - Date.parse(t.begin), 0);
  const km = trips.reduce((sum, t) => sum + t.distanceKm, 0);
  const firstBegin = Math.min(...trips.map((t) => Date.parse(t.begin)));
  const lastEnd = Math.max(...trips.map((t) => Date.parse(t.end)));
  // Parked is the time between the day's first start and its last stop that was not driving.
  const parked = trips.length > 1 ? lastEnd - firstBegin - driving : 0;
  return { km, driving, parked };
}

/** A day's heading on the timeline: the day, and how far and how long the unit drove and parked. */
export function DayHead({
  ymd,
  title,
  trips,
}: {
  ymd: string;
  /** In place of the day, for a span of several. */
  title?: string;
  trips: Trip[];
}) {
  const { km, driving, parked } = daySums(trips);
  return (
    <h3 className={cn(PART_HEAD, 'gap-2')}>
      <span className="shrink-0">
        {title ??
          (ymd === todayYmd()
            ? m.common_badge_today()
            : dayHeading.format(new Date(`${ymd}T00:00:00`)))}
      </span>
      {trips.length ? (
        <span className="tabular-nums ml-auto flex min-w-0 items-center gap-1.5 font-normal whitespace-nowrap text-muted-foreground">
          <span className="inline-flex items-center gap-1" title={m.common_term_distance()}>
            <Road className="size-3" />
            {Math.round(km)} km
          </span>
          <span className="inline-flex items-center gap-1" title={m.monitoring_tip_driving()}>
            <Watch className="size-3" />
            {span(driving)}
          </span>
          {parked > 0 ? (
            <span className="inline-flex items-center gap-1" title={m.common_badge_parked()}>
              <SquareParking className="size-3" />
              {span(parked)}
            </span>
          ) : null}
        </span>
      ) : null}
    </h3>
  );
}
