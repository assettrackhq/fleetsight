import { type ReactNode, useEffect } from 'react';
import { type Me, type Media, type MediaPage, type Unit, useLoad } from '@/api';
import { limits } from '@/app/limits';
import { CARD_GRID, IssueSkeletons } from '@/components/domain/IssueCard';
import { MediaCard } from '@/components/domain/media/card';
import { EmptyState, FailedState } from '@/components/ui/feedback';
import { addDays, ofDay, type When } from '@/domain/period';
import { todayYmd } from '@/domain/time';
import { ago, day } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { DayFeed, TIMELINE_DAYS } from './feed.js';
import { dayHeading, PART_HEAD } from './parts.js';

const listeners = new Set<() => void>();

/** A story changed in the pane beside the list, or from a card's menu: the lists read again. */
export function mediaChanged() {
  for (const fn of listeners) fn();
}

function useOnMediaChanged(reload: () => void) {
  useEffect(() => {
    listeners.add(reload);
    return () => {
      listeners.delete(reload);
    };
  }, [reload]);
}

/** What this unit has in the media library, newest first, as the library's cards; one opens beside. */
export function MediaModule({
  unit,
  me,
  when,
  picked,
  onPick,
}: {
  unit: Unit;
  me: Me;
  when: When;
  /** The story open in the pane beside this one. */
  picked: string | null;
  onPick: (media: Media | null) => void;
}) {
  const card = (item: Media) => (
    <MediaCard
      key={item.id}
      item={item}
      unit={unit}
      onOpen={() => onPick(item.id === picked ? null : item)}
      me={me}
      onChanged={mediaChanged}
      selected={item.id === picked}
    />
  );
  // The feed's whole reach in one read: most days are empty, and a read per day made each one
  // flash in and collapse while the feed walked back through them. Only when the reach holds more
  // than one page does each day read its own.
  const today = todayYmd();
  const {
    data: reach,
    error,
    reload,
  } = useLoad<MediaPage>(
    `/media?unit=${unit.id}&from=${ofDay(addDays(today, 1 - TIMELINE_DAYS)).from}&to=${ofDay(today).to}&pageSize=${limits().mediaPageMost}`,
  );
  useOnMediaChanged(reload);
  if (error && !reach)
    return <FailedState title={m.common_error_unreachable()} error={error} onRetry={reload} />;
  const known = !reach ? undefined : reach.total <= reach.media.length ? reach.media : null;
  return (
    <DayFeed
      unit={unit}
      when={when}
      empty={
        known?.length === 0 && inReachWindow(when.ymd, today) ? (
          <EmptyState
            title={m.monitoring_empty_media_quiet({ days: TIMELINE_DAYS })}
            text={
              unit.cameraLastClipAt
                ? m.monitoring_text_last_clip({ when: ago(unit.cameraLastClipAt) })
                : m.monitoring_text_no_clip_yet()
            }
          />
        ) : undefined
      }
      day={(d, register) => (
        <MediaDay key={d} unit={unit} ymd={d} card={card} register={register} known={known} />
      )}
    />
  );
}

/** Whether a day falls in the stretch the reach read covers: the last TIMELINE_DAYS ending today. */
export function inReachWindow(ymd: string, today = todayYmd()): boolean {
  return ymd >= addDays(today, 1 - TIMELINE_DAYS) && ymd <= today;
}

function MediaDay({
  unit,
  ymd,
  card,
  register,
  known,
}: {
  unit: Unit;
  ymd: string;
  card: (media: Media) => ReactNode;
  register: (el: HTMLElement | null) => void;
  /** The whole reach, read once; null when it did not fit one page, undefined while it loads. */
  known: Media[] | null | undefined;
}) {
  const period = ofDay(ymd);
  const today = todayYmd();
  const inReach = inReachWindow(ymd, today);
  const fromReach = inReach && known !== null;
  const {
    data: own,
    error: ownError,
    reload,
  } = useLoad<MediaPage>(
    fromReach
      ? null
      : `/media?unit=${unit.id}&from=${period.from}&to=${period.to}&pageSize=${limits().mediaPageMost}`,
  );
  useOnMediaChanged(reload);
  const data = fromReach
    ? known
      ? { media: known.filter((item) => day(new Date(item.startedAt)) === ymd) }
      : null
    : own;
  const media = [...(data?.media ?? [])].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  // While the reach loads only today holds a place, so nothing further down flashes in.
  if (fromReach && known === undefined && ymd !== today)
    return <section ref={register} data-day={ymd} />;
  if (ownError && !own)
    return (
      <section ref={register} data-day={ymd}>
        <FailedState title={m.common_error_unreachable()} error={ownError} onRetry={reload} />
      </section>
    );
  if (data && media.length === 0) return <section ref={register} data-day={ymd} />;
  const clips = media.filter((item) => item.kind !== 'photo');
  return (
    <section ref={register} data-day={ymd}>
      <h3 className={cn(PART_HEAD, 'gap-2')}>
        <span className="shrink-0">
          {ymd === today ? m.common_badge_today() : dayHeading.format(new Date(`${ymd}T00:00:00`))}
        </span>
        {media.length ? (
          <span className="tabular-nums ml-auto font-normal text-muted-foreground">
            {[
              clips.length ? m.monitoring_text_clips_count({ count: clips.length }) : null,
              media.length - clips.length
                ? m.monitoring_text_photos_count({ count: media.length - clips.length })
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        ) : null}
      </h3>
      <div className={cn(CARD_GRID, 'p-3')}>
        {data ? media.map(card) : <IssueSkeletons n={1} frames />}
      </div>
      {own && own.total > media.length ? (
        <p className="border-t border-border px-4 py-2 text-label text-muted-foreground">
          {m.monitoring_text_newest_of({ count: media.length, total: own.total })}
        </p>
      ) : null}
    </section>
  );
}
