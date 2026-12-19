import { useState } from 'react';
import { can } from '@/access';
import type { Me, Media, Unit } from '@/api';
import { addChannel, dropChannel, record, useRecordings } from '@/components/domain/recording';
import { UnitFootage } from '@/components/domain/video/footage';
import { UnitLive } from '@/components/domain/video/live';
import { LensLive, SquareArrowOutUpRight } from '@/components/icons';
import { Link } from '@/components/nav';
import { buttonStyles } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { ScrollArea } from '@/components/ui/scroll';
import { Segmented } from '@/components/ui/tabs';
import { restrictChannels, usableChannels } from '@/domain/channels';
import type { When } from '@/domain/period';
import { useKeptSearchParams } from '@/lib/searchParams';
import { m } from '@/paraglide/messages.js';
import { MediaModule } from './media.js';
import { DayBar } from './parts.js';

const VIDEO_TABS = ['live', 'history', 'library'] as const;
type VideoTab = (typeof VIDEO_TABS)[number];

/** A watched camera toggled on or off, kept in numeric order. */
export const toggleWatched = (on: number[], n: number): number[] =>
  on.includes(n) ? on.filter((x) => x !== n) : [...on, n].sort((a, b) => a - b);

/** A unit's video in one pane: the cameras now, the card's footage to pull, and what was kept. */
export function VideoModule({
  unit,
  me,
  when,
  media,
  onMedia,
}: {
  unit: Unit;
  me: Me;
  when: When;
  media?: string | null;
  onMedia: (media: Media | null) => void;
}) {
  const [params, setParams] = useKeptSearchParams();
  const asked = params.get('video') as VideoTab | null;
  const tab: VideoTab =
    asked && VIDEO_TABS.includes(asked) ? asked : unit.connected ? 'live' : 'library';
  return (
    <>
      <div className="shrink-0 border-b border-border px-4 py-2">
        <Segmented<VideoTab>
          value={tab}
          onChange={(next) =>
            setParams(
              (prev) => {
                const out = new URLSearchParams(prev);
                out.set('video', next);
                return out;
              },
              { replace: true },
            )
          }
          options={[
            { value: 'live', label: m.common_badge_live() },
            { value: 'history', label: m.common_term_history() },
            { value: 'library', label: m.common_term_library() },
          ]}
          className="w-full [&>button]:flex-1 [&>button]:justify-center"
        />
      </div>
      {tab === 'library' ? (
        <MediaModule unit={unit} me={me} when={when} picked={media ?? null} onPick={onMedia} />
      ) : (
        <ScrollArea className="flex-1">
          {tab === 'live' ? (
            <LiveModule unit={unit} me={me} wide={false} />
          ) : (
            <FootageModule unit={unit} me={me} when={when} wide={false} />
          )}
        </ScrollArea>
      )}
    </>
  );
}

// Every role may watch, so there is no permission branch here — only the camera's own state.
export function LiveModule({
  unit,
  me,
  wide = false,
  only,
}: {
  unit: Unit;
  me: Me;
  /** On the unit page: the cameras on share the box it fills, side by side. */
  wide?: boolean;
  /** The channels offered and streamed; all of them when absent. */
  only?: number[];
}) {
  const shown = only ? restrictChannels(unit, only) : unit;
  const kept = (list: number[]) => (only ? list.filter((n) => only.includes(n)) : list);
  const usable = usableChannels(shown);
  const recs = useRecordings().filter((r) => r.unitId === unit.id);
  const running = recs.find((r) => r.endedAt === null);
  const mayRecord = can(me, 'video.record');
  // Nothing streams until a camera is picked. For someone who may record, the cameras on are the
  // recording's; turning one on starts it, the last one off ends it.
  const [watched, setWatched] = useState<number[]>([]);
  const [watchedUnit, setWatchedUnit] = useState(unit.id);
  // A camera picked on another unit is not picked on this one.
  if (watchedUnit !== unit.id) {
    setWatchedUnit(unit.id);
    setWatched([]);
  }
  const on = kept(mayRecord ? (running?.channels ?? []) : watched);
  if (!unit.connected)
    return <EmptyState icon={<LensLive />} title={m.monitoring_empty_camera_quiet()} />;
  if (usable.length === 0)
    return <EmptyState icon={<LensLive />} title={m.monitoring_empty_channels_off()} />;
  const toggle = (n: number) => {
    if (!mayRecord) return setWatched(toggleWatched(on, n));
    if (on.includes(n)) dropChannel(unit.id, n);
    else if (running) addChannel(unit, n);
    else record(unit, [n]);
  };
  const pending = recs.find((r) => r.endedAt !== null) ?? null;
  return (
    <UnitLive
      unit={shown}
      channels={on}
      rec={mayRecord ? (running ?? null) : null}
      ended={pending}
      mayRecord={mayRecord}
      onCamera={toggle}
      onCameras={(picked) => record(unit, kept(picked))}
      fill={wide && on.length > 0}
      extra={
        <Link
          to={`/?view=live&unit=${unit.id}`}
          aria-label={m.monitoring_tip_open_in_live()}
          title={m.monitoring_tip_open_in_live()}
          className={buttonStyles('ghost', 'icon')}
        >
          <SquareArrowOutUpRight className="size-4" />
        </Link>
      }
    />
  );
}

export function FootageModule({
  unit,
  me,
  when,
  wide,
}: {
  unit: Unit;
  me: Me;
  when: When;
  wide: boolean;
}) {
  return (
    <>
      <DayBar when={when} unit={unit} />
      <div className={wide ? undefined : 'p-3'}>
        <UnitFootage
          unit={unit}
          me={me}
          period={when.period}
          compact={!wide}
          onDay={wide ? undefined : when.setYmd}
        />
      </div>
    </>
  );
}
