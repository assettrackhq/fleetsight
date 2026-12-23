import { useCallback, useMemo, useRef } from 'react';
import { type Track, type TrackPoint, type Unit, useLoad, type Zones } from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { type Mark, TrackMap } from '@/components/domain/maps';
import { RetryProblem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { useAllEvents, useQuery } from '../../load';
import { marksFor } from './info-helpers';
import type { BodyProps } from './model';

const NO_POINTS: TrackPoint[] = [];
const NO_MARKS: Mark[] = [];
const BADGE =
  'pointer-events-none rounded-md border border-border bg-card/95 px-2 py-1 text-label text-muted-foreground shadow-card';
const ERROR_BOX =
  'absolute top-2 right-2 z-10 flex max-w-[calc(100%-1rem)] items-center gap-2 rounded-md border border-border bg-card/95 px-2 py-1 shadow-card';

export function MapBody({ scope, config, period, go }: BodyProps) {
  const unit = scope.unit as Unit;
  const picks = (key: string) => config.fields.includes(key);
  const from = encodeURIComponent(period.from);
  const to = encodeURIComponent(period.to);
  const trackLoad = useQuery<Track>(
    picks('track') ? `/vehicles/${unit.id}/track?from=${from}&to=${to}` : null,
  );
  const taskLoad = useAllEvents(
    picks('tasks')
      ? `/events?unit=${unit.id}&from=${from}&to=${to}&pageSize=${PAGE_SIZE.period}`
      : null,
    POLL_MS.slow,
  );
  const zoneLoad = useLoad<Zones>('/zones');
  const zones = zoneLoad.error ? undefined : zoneLoad.data?.zones;
  const tasks = picks('tasks');
  // A poll hands a new `unit` and every render a new `go`, and rebuilding the marks collapses
  // fanned clusters, so the memo follows only what a mark shows.
  const goes = useRef(go);
  goes.current = go;
  const toMap = useCallback(() => goes.current('chronology', undefined, 'map'), []);
  const lat = unit.position?.latitude;
  const lon = unit.position?.longitude;
  const here = config.fields.length === 0 || picks('position');
  // biome-ignore lint/correctness/useExhaustiveDependencies: the unit counts by id and position
  const marks = useMemo<Mark[]>(() => {
    const all = marksFor({
      unit,
      here,
      tasks,
      events: taskLoad.data,
      onTask: (id) => goes.current('chronology', id),
      onPosition: toMap,
    });
    return all.length ? all : NO_MARKS;
  }, [unit.id, lat, lon, here, tasks, taskLoad.data, toMap]);
  const error = trackLoad.error ?? taskLoad.error ?? zoneLoad.error;
  const reloadAll = () => {
    trackLoad.reload();
    taskLoad.reload();
    zoneLoad.reload();
  };
  return (
    <div className="relative h-full">
      <TrackMap
        points={picks('track') ? (trackLoad.data?.points ?? NO_POINTS) : NO_POINTS}
        marks={marks}
        zones={zones}
      />
      {/* The top corner: the map's credits have the bottom one, and their links have to be read. */}
      <div className="absolute top-2 left-2 flex max-w-[calc(100%-1rem)] flex-col items-start gap-1">
        {unit.address && picks('address') ? (
          <button
            type="button"
            onClick={toMap}
            className="max-w-full cursor-pointer truncate rounded-md border border-border bg-card/95 px-2 py-1 text-left text-label shadow-card"
          >
            {unit.address}
          </button>
        ) : null}
        {picks('track') && trackLoad.loading ? (
          <span className={BADGE}>{m.unit_text_loading_track()}</span>
        ) : null}
      </div>
      <RetryProblem error={error} onRetry={reloadAll} className={ERROR_BOX} />
    </div>
  );
}
