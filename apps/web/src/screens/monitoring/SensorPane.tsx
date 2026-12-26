// The fourth pane for sensors: how the picked sensors moved over a window, a lane each on one time
// axis and one crosshair, as the event and the trip draw them. Zooming or panning moves them all.

import { useEffect, useMemo, useState } from 'react';
import { type SensorSeries, type TrackPoint, type Unit, useLoad } from '@/api';
import { TrendLanes } from '@/charts/trend';
import { drawn, type Nav, type Span, useFollow } from '@/charts/zoom';
import { DayStrip } from '@/components/domain/DayStrip';
import type { EventClock } from '@/components/domain/event';
import { fixOfPoint } from '@/components/domain/event/series';
import { lanesOf, usePicked } from '@/components/domain/timeline';
import { EmptyState, FailedState, Skeletons } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { seriesOf } from '@/domain/camera';
import type { When } from '@/domain/period';
import { m } from '@/paraglide/messages.js';

export function SensorPane({
  unit,
  when,
  clock,
  onTrack,
  onSeries,
  onClose,
  className,
}: {
  unit: Unit;
  /** The day the other panes show; the charts span it. */
  when: When;
  /** The moment under the crosshair, shared with the map behind the panes. */
  clock: EventClock;
  /** The window's path, for the map behind the panes. */
  onTrack: (points: TrackPoint[]) => void;
  /** The readings, for the label by the map's dot. */
  onSeries: (series: SensorSeries | null) => void;
  onClose: () => void;
  className?: string;
}) {
  // A moment pinned on the map stays on the charts once the pointer has left it.
  const hover = clock.hover ?? clock.now;
  const [picked] = usePicked();
  const span = { from: Date.parse(when.period.from), to: Date.parse(when.period.to) };
  const {
    data: read,
    error,
    reload,
  } = useLoad<SensorSeries>(
    `/vehicles/${unit.id}/sensors/series?from=${when.period.from}&to=${when.period.to}`,
  );
  const data = useMemo(() => seriesOf(unit, read), [unit, read]);
  const [zoom, setZoom] = useState<Span | null>(null);
  const view = zoom ?? span;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another unit or day starts unzoomed
  useEffect(() => setZoom(null), [unit.id, when.period.from, when.period.to]);
  useFollow(clock.now, view, span, setZoom);
  const nav: Nav = { whole: span, onView: setZoom };
  const all = useMemo(() => (data?.points ?? []).map((p) => Date.parse(p.at)), [data]);
  const [lo, hi] = drawn(all, view);
  const points = (data?.points ?? []).slice(lo, hi);
  const times = all.slice(lo, hi);
  // The sensors picked in the module, on an event or a trip: one list, charted one under the other.
  const shown = picked.flatMap((p) => {
    const sensor = data?.sensors.find((s) => s.key === p.key);
    return sensor ? [{ ...sensor, slot: p.slot }] : [];
  });
  const label =
    shown.length === 1 ? (shown[0]?.label ?? m.common_term_sensors()) : m.common_term_sensors();

  const track = useMemo<TrackPoint[]>(() => (data?.points ?? []).flatMap(fixOfPoint), [data]);
  useEffect(() => {
    onTrack(track);
    return () => onTrack([]);
  }, [track, onTrack]);

  useEffect(() => {
    if (!data) return;
    onSeries(data);
    return () => onSeries(null);
  }, [data, onSeries]);

  return (
    <Panel
      title={label}
      pane="sensor"
      onClose={onClose}
      focus={`/units/${unit.id}`}
      // Beside the sensors it charts, a folded pane would only leave a gap.
      foldable={false}
      className={className}
    >
      <div className="border-b border-border px-4 py-3">
        <DayStrip unitId={unit.id} ymd={when.ymd} onYmd={when.setYmd} metric="messages" size={4} />
      </div>
      {error && data ? (
        <div className="px-4 pt-3">
          <Problem error={error} />
        </div>
      ) : null}

      {!data ? (
        error ? (
          <FailedState title={m.common_error_unreachable()} error={error} onRetry={reload} />
        ) : (
          <div className="space-y-2 p-3">
            <Skeletons n={3} className="h-20 w-full" />
          </div>
        )
      ) : data.points.length === 0 ? (
        <EmptyState title={m.monitoring_empty_no_messages_day()} />
      ) : (
        <div className="p-4">
          <TrendLanes
            label={m.monitoring_tip_chart({ label })}
            times={times}
            lines={lanesOf(data, picked, points)}
            span={view}
            at={hover ?? times.filter((t) => t <= view.to).pop() ?? view.to}
            hovering={hover !== null}
            onHover={clock.setHover}
            nav={nav}
          />
        </div>
      )}
    </Panel>
  );
}
