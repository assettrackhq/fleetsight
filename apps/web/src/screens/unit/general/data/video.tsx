// Video: the unit's video tab in a card. Its cameras live, the clips the library kept over the
// period, or the footage asked off its card. Across many units, the same over each of them, and a
// grid of their cameras live.

import { useSearchParams } from 'react-router-dom';
import { LoadMore, type Media, type MediaPage, type SdRequest, useInfinite, useLoad } from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { CARD_GRID } from '@/components/domain/IssueCard';
import { MediaCard } from '@/components/domain/media/card';
import { Beat } from '@/components/domain/modules/feed.js';
import { LiveModule } from '@/components/domain/modules/video.js';
import { filesOf } from '@/components/domain/story-media';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { LensLive, Reel, SdCard } from '@/components/icons';
import { useGo } from '@/components/nav';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { ScrollArea } from '@/components/ui/scroll';
import { channelName, channelsOf } from '@/domain/channels';
import { REQUEST_META } from '@/domain/meta';
import { clockExact } from '@/format';
import { m } from '@/paraglide/messages.js';
import { ChartBody } from './custom';
import { ChartRows, charted, countOf } from './custom-panel';
import { type BodyProps, keeps, type Only, type Scope, type Source, unitsQuery } from './model';
import { useScopeUnits } from './scope';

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
  const [, setParams] = useSearchParams();
  const navigate = useGo();
  return (part: 'library' | 'requests', open?: string) =>
    scope.unit
      ? openTab(setParams, part, open)
      : navigate(`/video/${part}${open ? `?open=${open}` : ''}`);
}

function openTab(
  setParams: ReturnType<typeof useSearchParams>[1],
  part: 'library' | 'requests',
  open?: string,
) {
  setParams((p) => {
    p.set('tab', 'video');
    p.set('video', part);
    if (open) p.set('open', open);
    else p.delete('open');
    p.delete('view');
    return p;
  });
}

function Library({ scope, me, config, period }: BodyProps) {
  const open = useOpen(scope);
  const units = useScopeUnits(scope);
  const { data, reload } = useLoad<MediaPage>(
    `/media?${unitsQuery(scope)}&from=${period.from}&to=${period.to}&pageSize=${PAGE_SIZE.period}`,
  );
  if (!data) return <Skeletons n={3} className={ROW_SKELETON} />;
  const camera = (item: Media) =>
    filesOf(item).some((f) => f.channel === null || keeps(config, 'camera', String(f.channel)));
  const media = data.media
    .filter((item) => item.status !== 'gone' && camera(item))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  if (media.length === 0) return <EmptyState icon={<Reel />} title={m.unit_empty_no_clips()} />;
  return (
    <ScrollArea className="h-full">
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
    </ScrollArea>
  );
}

function Requests({ scope, config }: BodyProps) {
  const open = useOpen(scope);
  const units = useScopeUnits(scope);
  const { items, total, more } = useInfinite<SdRequest>(
    `/sd/requests?${unitsQuery(scope)}`,
    'requests',
    POLL_MS.live,
  );
  if (!items || !units) return <Skeletons n={3} className={ROW_SKELETON} />;
  const mine = items.filter((r) => r.channels.some((n) => keeps(config, 'camera', String(n))));
  if (mine.length === 0)
    return <EmptyState icon={<SdCard />} title={m.common_empty_no_requests()} />;
  const lineOf = (id: string, channels: number[]) => {
    const unit = units.find((u) => u.id === id);
    const cameras = unit ? channels.map((n) => channelName(unit, n)).join(', ') : '';
    return scope.unit || !unit ? cameras : m.unit_text_unit_cameras({ unit: unit.name, cameras });
  };
  return (
    <ScrollArea className="h-full">
      <ol>
        {mine.map((r) => (
          <Beat
            key={r.id}
            at={r.askedAt}
            dot="clip"
            onClick={() => open('requests')}
            title={`${clockExact(r.from)} – ${clockExact(r.to)}`}
            line={lineOf(r.vehicleId, r.channels)}
            aside={<Badge tone={REQUEST_META[r.status].tone}>{REQUEST_META[r.status].label}</Badge>}
          />
        ))}
      </ol>
      <LoadMore key={items.length} onMore={more} done={items.length >= total} />
    </ScrollArea>
  );
}

/** The scope's units whose camera is online, each with its own cameras, nothing streaming until picked. */
function LiveGrid({ scope, me }: BodyProps) {
  const units = useScopeUnits(scope);
  if (!units) return <Skeletons n={2} className={ROW_SKELETON} />;
  const online = units.filter((u) => u.connected).slice(0, MOST_LIVE);
  if (online.length === 0)
    return <EmptyState icon={<LensLive />} title={m.unit_empty_no_camera_online()} />;
  return (
    <ScrollArea className="h-full">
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
  // shortcut: live shows every camera, since LiveModule has no channel filter; add one if asked.
  return scope.unit ? <LiveModule unit={scope.unit} me={props.me} /> : <LiveGrid {...props} />;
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
