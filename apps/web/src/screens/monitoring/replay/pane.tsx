// The focused unit beside the playback: its name, then three sections that fold alike. Video plays
// the cards, Gallery shows what is kept of the unit, and Sensors charts the clock's window and
// cursor, which zooming and seeking move on the lanes too.

import type { RefObject } from 'react';
import { can } from '@/access';
import { type Me, type SensorSeries, type Unit, useLoad } from '@/api';
import type { Nav, Span } from '@/charts/zoom';
import { SensorAdd, SensorPanel, usePicked } from '@/components/domain/timeline';
import { Link } from '@/components/nav';
import { Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { seriesOf } from '@/domain/camera';
import { eventName, levelMeta } from '@/domain/meta';
import type { Period } from '@/domain/period';
import { rememberReturn } from '@/lib/back';
import { m } from '@/paraglide/messages.js';
import { Fold } from './fold';
import { Gallery } from './gallery';
import type { Loaded } from './lane';
import { secondOf } from './math';
import { CardLive, type Watch } from './watch';

export function FocusPane({
  me,
  unit,
  period,
  events,
  view,
  nav,
  t,
  onSeek,
  channel,
  photo,
  kept,
  onKept,
  cards,
  made,
  watch,
  onWatch,
  onCardTime,
  onClose,
  className,
}: {
  me: Me;
  unit: Unit;
  period: Period;
  events: Loaded['events'];
  /** The window the lanes show, shared with the sensors. */
  view: Span;
  nav: Nav;
  t: number;
  onSeek: (t: number) => void;
  /** The camera a still is taken of. */
  channel: number | null;
  /** The second and channel a still was asked for on this unit. */
  photo: { at: number; channel: number } | null;
  /** The kept still or clip drawn large in the gallery; null is the newest. */
  kept: string | null;
  onKept: (id: string | null) => void;
  /** Where the card tiles are, for the lane to seek. */
  cards: RefObject<HTMLDivElement | null>;
  /** The card the last footage request made for this unit. */
  made: string | null;
  /** The cards played from a moment. */
  watch: Watch | null;
  onWatch: (next: Watch | null) => void;
  onCardTime: (played: number, loaded: number) => void;
  onClose: () => void;
  className?: string;
}) {
  return (
    <Panel
      title={unit.name}
      onClose={onClose}
      expandable={false}
      foldable={false}
      className={className}
    >
      <div className="space-y-3 p-3">
        {channel === null ? null : (
          <>
            <Fold name="video" title={m.common_term_video()}>
              {made ? (
                <p className="text-label">
                  {m.monitoring_receipt_task_created()}{' '}
                  <Link
                    to={`/events/${made}`}
                    onClick={rememberReturn}
                    className="font-medium text-accent hover:underline"
                  >
                    {m.parts_button_open_it()}
                  </Link>
                </p>
              ) : null}
              <CardLive
                unit={unit}
                watch={watch}
                at={secondOf(t)}
                onWatch={onWatch}
                onTime={onCardTime}
                mayRecord={can(me, 'video.record')}
                box={cards}
              />
            </Fold>
            <Fold name="gallery" title={m.monitoring_term_gallery()} reveal={kept}>
              <Gallery
                key={unit.id}
                unit={unit}
                period={period}
                asked={photo}
                shown={kept}
                onShow={(id, at) => {
                  onKept(id);
                  onSeek(at);
                }}
              />
            </Fold>
          </>
        )}
        <Sensors
          key={`${unit.id}|${period.from}|${period.to}`}
          unit={unit}
          period={period}
          events={events}
          view={view}
          nav={nav}
          t={t}
          onSeek={onSeek}
        />
      </div>
    </Panel>
  );
}

/** The event card's sensor panel over the playback's window, its cursor the clock's. */
function Sensors({
  unit,
  period,
  events,
  view,
  nav,
  t,
  onSeek,
}: {
  unit: Unit;
  period: Period;
  events: Loaded['events'];
  view: Span;
  nav: Nav;
  t: number;
  onSeek: (t: number) => void;
}) {
  const [picked, pick] = usePicked();
  const { data: read, error } = useLoad<SensorSeries>(
    `/vehicles/${unit.id}/sensors/series?from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}`,
  );
  const data = seriesOf(unit, read);
  return (
    <Fold
      name="sensors"
      title={m.common_term_sensors()}
      actions={data ? <SensorAdd series={data} picked={picked} onPicked={pick} /> : null}
    >
      <Problem error={error} />
      {data ? (
        <SensorPanel
          series={data}
          picked={picked}
          onPicked={pick}
          window={view}
          clip={null}
          now={t}
          ticks={events.map((e) => ({
            at: Date.parse(e.occurredAt),
            label: eventName(e.type),
            tone: levelMeta(e.severity).tone,
          }))}
          onSeek={onSeek}
          nav={nav}
          untitled
        />
      ) : error ? null : (
        <Skeleton className="h-24 w-full" />
      )}
    </Fold>
  );
}
