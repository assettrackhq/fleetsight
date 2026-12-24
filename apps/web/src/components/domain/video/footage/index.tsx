// A unit's day for picking footage off its card: what each camera's card holds, the speed and the
// events, and a window of up to five minutes dragged over all of it.

import { useEffect, useMemo, useRef, useState } from 'react';
import { can } from '@/access';
import {
  api,
  type EventPage,
  type Me,
  type SdClips,
  type SensorSeries,
  type Unit,
  useLoad,
  useSend,
} from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';
import { fixOfPoint } from '@/components/domain/event/series';
import { DayTimeline, ZoomBar } from '@/components/domain/video/DayTimeline';
import { Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { usableChannels } from '@/domain/channels';
import { eventName } from '@/domain/meta';
import { ofDay, type Period } from '@/domain/period';
import { DAY_MS, iso, todayYmd } from '@/domain/time';
import { span as spanOf, day as ymdOf } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { type Quality, RequestControls } from './controls';
import { RecentRequests } from './requests';
import { useSelection } from './selection';
import { longestPull, pullBody } from './shared.js';

export function UnitFootage({
  unit,
  me,
  period,
  compact = false,
  onDay,
}: {
  unit: Unit;
  me: Me;
  /** The stretch the page shows; the timeline spans all of it. */
  period: Period;
  /** In a pane beside the map: the card's timeline and the request only, the map being beside it. */
  compact?: boolean;
  /** Scrolling the lanes into another day picks that day, so the lanes run on without end. */
  onDay?: (ymd: string) => void;
}) {
  const range = period;
  // The picked day opens in view, but the lanes run on into the day before and the day after
  // (up to now), so a moment near midnight can be reached by scrolling across it.
  const day = { from: Date.parse(range.from), to: Date.parse(range.to) };
  // Capped at the end of today, not at now: a bound that moved every render would refetch forever.
  const whole = {
    from: day.from - DAY_MS,
    to: Math.min(day.to + DAY_MS, Date.parse(ofDay(todayYmd()).to)),
  };
  const [off, setOff] = useState<number[]>([]);

  const q = `from=${iso(whole.from)}&to=${iso(whole.to)}`;
  const { data: card, error } = useLoad<SdClips>(`/vehicles/${unit.id}/sd?${q}`);
  const { shown, setShown, setPicked, selection, view, zoom, moveFrom, moveTo } = useSelection(
    day,
    whole,
    card?.clips ?? [],
  );
  const { data: series } = useLoad<SensorSeries>(`/vehicles/${unit.id}/sensors/series?${q}`);
  const { data: events } = useLoad<EventPage>(
    `/events?unit=${unit.id}&${q}&pageSize=${PAGE_SIZE.strip}`,
  );
  const { send, busy, error: askError } = useSend();

  // A new period starts from its own footage, not from where the last one was left.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on the period only
  useEffect(() => {
    if (following.current) following.current = false;
    else {
      setPicked(null);
      setShown(null);
    }
  }, [range.from, range.to]);

  // The middle of the view crossing midnight moves the day along, keeping the view and the
  // selection where they are: both are moments, not times of a day.
  const following = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the view is the trigger
  useEffect(() => {
    if (!onDay || !shown) return;
    const middle = (shown.from + shown.to) / 2;
    if (middle >= day.from && middle < day.to) return;
    following.current = true;
    onDay(ymdOf(new Date(middle)));
  }, [shown]);

  const clips = card?.clips ?? [];
  const lanes = usableChannels(unit).map(({ n, name }) => ({ n, name }));
  const track = useMemo(() => (series?.points ?? []).flatMap(fixOfPoint), [series]);
  const speed = track.map((p) => ({ at: Date.parse(p.at), kmh: p.position.speed }));
  const marks = (events?.events ?? []).map(({ event }) => ({
    at: Date.parse(event.occurredAt),
    label: eventName(event.type, event.detail),
  }));

  const channels = lanes.map((l) => l.n).filter((n) => !off.includes(n));
  const estimate = clips
    .filter((c) => channels.includes(c.channel))
    .reduce((sum, c) => {
      const a = Date.parse(c.begin);
      const b = Date.parse(c.end);
      const overlap = Math.min(b, selection.to) - Math.max(a, selection.from);
      return overlap > 0 && b > a ? sum + (c.sizeBytes * overlap) / (b - a) : sum;
    }, 0);
  const online = unit.connected && !card?.offline;
  const mayAsk = can(me, 'sd.request');

  const [asked, setAsked] = useState(0);
  const [quality, setQuality] = useState<Quality>('sd');
  // A new unit starts with its own channels, quality and selection, not the last one's.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on the unit only
  useEffect(() => {
    setPicked(null);
    setShown(null);
    setOff((prev) => (prev.length ? [] : prev));
    setQuality('sd');
    setAsked(0);
  }, [unit.id]);
  async function ask() {
    const queued = await send(
      () => api.post('/sd/requests', pullBody(unit, channels, selection, online, quality)),
      // Beside the map the request shows up in the list under it, so it says nothing more.
      compact ? undefined : online ? m.unit_receipt_requested() : m.unit_receipt_queued(),
    );
    if (queued !== undefined) setAsked((n) => n + 1);
  }

  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'}>
      <Problem error={error} />
      <Problem error={askError} />

      <ZoomBar
        span={spanOf(view.to - view.from)}
        onZoom={zoom}
        onReset={() => setShown(null)}
        reset={Boolean(shown)}
        className={cn(compact && 'hidden')}
      />

      {!card && !error ? (
        <Skeleton className="h-28 w-full" />
      ) : (
        <DayTimeline
          view={view}
          day={whole}
          onView={setShown}
          selection={selection}
          onSelection={setPicked}
          longest={longestPull()}
          lanes={lanes}
          clips={clips}
          speed={compact ? undefined : speed}
          marks={marks}
        />
      )}

      <RequestControls
        compact={compact}
        selection={selection}
        moveFrom={moveFrom}
        moveTo={moveTo}
        estimate={estimate}
        lanes={lanes}
        off={off}
        setOff={setOff}
        online={online}
        mayAsk={mayAsk}
        busy={busy}
        channels={channels}
        ask={ask}
        quality={quality}
        setQuality={setQuality}
      />

      {compact ? <RecentRequests key={unit.id} unit={unit} asked={asked} /> : null}
    </div>
  );
}
