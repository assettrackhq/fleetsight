// A unit's chronology: trips, parking and the tasks in them, read as a list, a table or a map with
// a track player. Whatever is picked opens in the one pane beside the view, named in `open=`.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Me, People, Track, TrackPoint, Trips, Unit } from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { SplitView } from '@/components/layout/SplitView';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/tabs';
import type { When } from '@/domain/period';
import { useKeptSearchParams } from '@/lib/searchParams';
import { m } from '@/paraglide/messages.js';
import { useAllEvents, useQuery } from '../load';
import { oneDayPeriod, UnitPeriod } from '../period';
import { ChronologyFind, useNarrow } from './find';
import { legsOf, narrowLegs } from './list';
import { readOpen } from './open';
import { openedInSpan, openedPane } from './openedPane';
import { ChronologyMap } from './player';
import type { Range } from './player/scrubber';
import { useEscapeClose, useShow } from './show';
import { ChronologyTable } from './table';
import { ChronologyList } from './view';

const NO_POINTS: TrackPoint[] = [];

export const VIEWS = [
  { value: 'list', label: m.common_term_list() },
  { value: 'table', label: m.common_term_table() },
  { value: 'map', label: m.common_term_map() },
] as const;
export type ChronologyView = (typeof VIEWS)[number]['value'];

export const viewOf = (value: string | null): ChronologyView =>
  VIEWS.find((v) => v.value === value)?.value ?? 'list';

export function UnitChronology({ unit, me, when }: { unit: Unit; me: Me; when: When }) {
  const [params, setParams] = useKeptSearchParams();
  const view = viewOf(params.get('view'));
  const raw = params.get('open');
  const opened = useMemo(() => readOpen(raw), [raw]);
  const show = useShow(setParams);
  const [scope, setScope] = useState<Range | null>(null);
  const find = useNarrow();

  useEscapeClose(raw, show);

  const { from, to } = when.period;
  const spanKey = `${unit.id}|${from}|${to}`;
  const held = useRef(spanKey);
  // A new unit or period drops the old scrubber scope and whatever old span was open.
  useEffect(() => {
    if (held.current === spanKey) return;
    held.current = spanKey;
    setScope(null);
    show(null, undefined, true);
  }, [spanKey, show]);

  const tripsQuery = useQuery<Trips>(
    `/vehicles/${unit.id}/trips?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    POLL_MS.slow,
    'events',
  );
  const activity = useAllEvents(
    `/events?unit=${unit.id}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&pageSize=${PAGE_SIZE.period}`,
    POLL_MS.slow,
    'events',
  );
  const peopleQuery = useQuery<People>('/users');
  const trackQuery = useQuery<Track>(
    `/vehicles/${unit.id}/track?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  );
  const trips = tripsQuery.data;
  const people = peopleQuery.data;
  const track = trackQuery.data;

  const tasks = useMemo(() => activity.data?.map((row) => row.event) ?? [], [activity.data]);
  const allLegs = useMemo(
    () => legsOf(trips?.trips ?? [], tasks, { from, to }),
    [trips, tasks, from, to],
  );
  const { kind, type, who, q } = find.narrow;
  const legs = useMemo(
    () => narrowLegs(allLegs, { kind, type, who, q }, people),
    [allLegs, kind, type, who, q, people],
  );
  const kept = useMemo(() => legs.flatMap((l) => l.events), [legs]);
  const points = track?.points ?? NO_POINTS;
  const loading = tripsQuery.loading || activity.loading;
  const loaded = trips !== null && activity.data !== null;
  const present = !opened || !loaded || openedInSpan(opened, trips?.trips ?? [], allLegs);

  useEffect(() => {
    if (loaded && opened && !present) show(null, undefined, true);
  }, [loaded, opened, present, show]);

  const pane = openedPane(present ? opened : null, {
    raw,
    unit,
    trips: trips?.trips ?? [],
    legs: allLegs,
    people,
    me,
    show,
    onSaved: tripsQuery.reload,
  });

  const failed = [
    { error: tripsQuery.error, reload: tripsQuery.reload },
    { error: activity.error, reload: activity.reload },
    { error: peopleQuery.error, reload: peopleQuery.reload },
    { error: trackQuery.error, reload: trackQuery.reload },
  ].filter((item): item is { error: string; reload: () => void } => item.error !== null);
  const problems = [...new Set(failed.map((item) => item.error))];

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <ChronologyFind {...find} tasks={tasks} people={people} />
        <Segmented<ChronologyView>
          value={view}
          onChange={(next) =>
            setParams(
              (p) => {
                if (next === 'list') p.delete('view');
                else p.set('view', next);
                return p;
              },
              { replace: true },
            )
          }
          options={[...VIEWS]}
        />
        <UnitPeriod />
      </div>
      {failed.length ? (
        <div className="flex flex-wrap items-center gap-2">
          {problems.map((error) => (
            <Problem key={error} error={error} />
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              for (const item of failed) item.reload();
            }}
          >
            {m.common_button_try_again()}
          </Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        <SplitView fill storageKey="fs.split.unit.chronology" aside={pane}>
          {view === 'table' ? (
            <ChronologyTable legs={legs} loading={loading} open={raw} onOpen={show} />
          ) : view === 'map' ? (
            <ChronologyMap
              points={track ? points : null}
              trips={trips?.trips ?? []}
              tasks={kept}
              period={when.period}
              scope={scope}
              onScope={setScope}
              open={raw}
              onOpen={show}
            />
          ) : (
            <ChronologyList
              trips={trips}
              legs={legs}
              loading={loading}
              people={people}
              opened={present ? opened : null}
              when={when}
              oneDay={oneDayPeriod(when.period)}
              show={show}
            />
          )}
        </SplitView>
      </div>
    </>
  );
}
