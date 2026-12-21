// Video: the unit's video tab in a card. Its cameras live, the clips the library kept over the
// period, or the footage asked off its card. Across many units, the same over each of them, and a
// grid of their cameras live.

import { LoadMore, type Media, type SdRequest, useInfinite } from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { CARD_GRID } from '@/components/domain/IssueCard';
import { MediaCard } from '@/components/domain/media/card';
import { Beat } from '@/components/domain/modules/feed.js';
import { LiveModule } from '@/components/domain/modules/video.js';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { LensLive, Reel, SdCard } from '@/components/icons';
import { Link, useGo } from '@/components/nav';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { RetryProblem } from '@/components/ui/notice';
import { ScrollArea } from '@/components/ui/scroll';
import { channelName, channelsOf } from '@/domain/channels';
import { REQUEST_META } from '@/domain/meta';
import { clockExact, day } from '@/format';
import { useKeptSearchParams } from '@/lib/searchParams';
import { m } from '@/paraglide/messages.js';
import { ChartBody } from './custom';
import { ChartRows, charted, countOf } from './custom-panel';
import { type BodyProps, type Only, type Scope, type Source, unitsQuery } from './model';
import { useScopeUnits } from './scope';
import {
  clipKept,
  liveChannels,
  liveConnected,
  requestKept,
  videoPath,
  videoTabParams,
} from './video-rules';

/** Live video costs the SIM per stream: a card shows this many units' cameras at the most. */
const MOST_LIVE = 6;

function useOnly({ unit }: Scope): Only[] {
  // Cameras are numbered per unit, so only one unit's can be picked by name.
  if (!unit) return [];
  return [
    {
      key: 'camera',
      label: m.unit_term_cameras(),
      options: channelsOf(unit).map((c) => ({ value: String(c.n), label: c.name })),
    },
  ];
}

/**
 * Opens the unit's video tab on a part: the general tab's go() cannot name one. Off a unit's page,
 * the fleet's library or requests.
 */
function useOpen(scope: Scope) {
  const [, setParams] = useKeptSearchParams();
  const navigate = useGo();
  return (
    part: 'library' | 'requests',
    open?: string,
    context?: { unit?: string; day?: string },
  ) => {
    if (scope.unit) {
      setParams((p) => videoTabParams(p, part, open, context?.day));
      return;
    }
    void navigate(videoPath(part, open, context));
  };
}

/** Keyed by path, so another period or scope never shows the previous one's clips. */
function Library(props: BodyProps) {
  const path = `/media?${unitsQuery(props.scope)}&from=${props.period.from}&to=${props.period.to}&pageSize=${PAGE_SIZE.period}`;
  return <Clips key={path} path={path} {...props} />;
}

function Clips({ path, scope, me, config }: BodyProps & { path: string }) {
  const open = useOpen(scope);
  const { units, error: unitsError } = useScopeUnits(scope);
  const { items, total, error, more, reload } = useInfinite<Media>(path, 'media');
  if (unitsError && !units) return <RetryProblem error={unitsError} />;
  if (error && !items) return <RetryProblem error={error} onRetry={reload} />;
  if (!items) return <Skeletons n={3} className={ROW_SKELETON} />;
  const media = items
    .filter((item) => clipKept(item, config))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const loaded = items.length >= total;
  if (media.length === 0 && loaded)
    return (
      <>
        <RetryProblem error={unitsError} />
        <RetryProblem error={error} onRetry={reload} />
        <EmptyState icon={<Reel />} title={m.unit_empty_no_clips()} />
      </>
    );
  return (
    <ScrollArea className="h-full">
      <RetryProblem error={unitsError} />
      <RetryProblem error={error} onRetry={reload} />
      {media.length === 0 ? (
        <Skeletons n={3} className={ROW_SKELETON} />
      ) : (
        <div className={`${CARD_GRID} p-3`}>
          {media.map((item) => (
            <MediaCard
              key={item.id}
              item={item}
              unit={units?.find((u) => u.id === item.vehicleId) ?? null}
              me={me}
              onChanged={reload}
              onOpen={() => open('library', item.id)}
            />
          ))}
        </div>
      )}
      <LoadMore key={items.length} onMore={more} done={loaded} />
    </ScrollArea>
  );
}

function Requests(props: BodyProps) {
  const path = `/sd/requests?${unitsQuery(props.scope)}`;
  return <Asked key={path} path={path} {...props} />;
}

function Asked({ path, scope, config }: BodyProps & { path: string }) {
  const open = useOpen(scope);
  const { units, error: unitsError } = useScopeUnits(scope);
  const { items, total, error, more, reload } = useInfinite<SdRequest>(
    path,
    'requests',
    POLL_MS.live,
  );
  if (unitsError && !units) return <RetryProblem error={unitsError} />;
  if (error && !items) return <RetryProblem error={error} onRetry={reload} />;
  if (!items || !units) return <Skeletons n={3} className={ROW_SKELETON} />;
  const mine = items.filter((r) => requestKept(r, config));
  const loaded = items.length >= total;
  const lineOf = (id: string, channels: number[]) => {
    const unit = units.find((u) => u.id === id);
    const cameras = unit ? channels.map((n) => channelName(unit, n)).join(', ') : '';
    return scope.unit || !unit ? cameras : m.unit_text_unit_cameras({ unit: unit.name, cameras });
  };
  return (
    <ScrollArea className="h-full">
      <RetryProblem error={unitsError} />
      <RetryProblem error={error} onRetry={reload} />
      {mine.length === 0 ? (
        loaded ? (
          <EmptyState
            icon={<SdCard />}
            title={
              items.length === 0 ? m.common_empty_no_requests() : m.common_empty_nothing_matches()
            }
            text={items.length === 0 ? undefined : m.common_text_nothing_matches()}
          />
        ) : (
          <Skeletons n={3} className={ROW_SKELETON} />
        )
      ) : (
        <ol>
          {mine.map((r) => (
            <Beat
              key={r.id}
              at={r.askedAt}
              dot="clip"
              onClick={() =>
                open('requests', undefined, {
                  unit: r.vehicleId,
                  day: day(new Date(r.from)),
                })
              }
              title={`${clockExact(r.from)} – ${clockExact(r.to)}`}
              line={lineOf(r.vehicleId, r.channels)}
              aside={
                <Badge tone={REQUEST_META[r.status].tone}>{REQUEST_META[r.status].label}</Badge>
              }
            />
          ))}
        </ol>
      )}
      <LoadMore key={items.length} onMore={more} done={loaded} />
    </ScrollArea>
  );
}

/** The scope's units whose camera is online, each with its own cameras, nothing streaming until picked. */
function LiveGrid({ scope, me }: BodyProps) {
  const { units, error } = useScopeUnits(scope);
  if (error && !units) return <RetryProblem error={error} />;
  if (!units) return <Skeletons n={2} className={ROW_SKELETON} />;
  const { shown: online, hidden } = liveConnected(units, MOST_LIVE);
  if (online.length === 0)
    return (
      <>
        <RetryProblem error={error} />
        <EmptyState icon={<LensLive />} title={m.unit_empty_no_camera_online()} />
      </>
    );
  return (
    <ScrollArea className="h-full">
      <RetryProblem error={error} />
      {hidden > 0 ? (
        <div className="px-3 pt-2 text-label text-muted-foreground">
          <Link to="/?view=live" className="hover:text-foreground">
            {m.unit_text_more_online({ count: hidden })}
          </Link>
        </div>
      ) : null}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-2 p-2">
        {online.map((unit) => (
          <section key={unit.id} className="flex min-w-0 flex-col rounded-md border border-border">
            <h4 className="flex items-center gap-1.5 px-3 pt-2 text-body font-medium">
              <UnitVehicle unit={unit} size={16} />
              <span className="truncate">{unit.name}</span>
            </h4>
            <LiveModule unit={unit} me={me} />
          </section>
        ))}
      </div>
    </ScrollArea>
  );
}

function Body(props: BodyProps) {
  const { scope, config } = props;
  if (charted(config.show)) return <ChartBody {...props} />;
  if (config.show === 'library') return <Library {...props} />;
  if (config.show === 'requests') return <Requests {...props} />;
  if (scope.unit) {
    const only = config.only.camera?.length ? liveChannels(scope.unit, config) : undefined;
    return <LiveModule key={only?.join(',')} unit={scope.unit} me={props.me} only={only} />;
  }
  return <LiveGrid {...props} />;
}

export const VIDEO: Source = {
  key: 'video',
  label: m.common_term_video(),
  icon: LensLive,
  shows: ['live', 'library', 'requests', 'number', 'bars'],
  many: ['live', 'library', 'requests', 'number', 'bars'],
  defaults: { show: 'live', fields: [], only: {} },
  size: { w: 6, h: 4 },
  flush: (show) => !charted(show),
  useFields: () => [],
  useOnly,
  Body,
  chart: countOf(m.unit_term_clips(), 'media', m.unit_term_clips()),
  Extra: ChartRows,
};
