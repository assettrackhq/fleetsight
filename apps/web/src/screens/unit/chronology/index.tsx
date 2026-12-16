// A unit's chronology: trips, parking and the tasks in them, read as a list, a table or a map with
// a track player. Whatever is picked opens in the one pane beside the view, named in `open=`.

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  type EventPage,
  type Me,
  type People,
  type Track,
  type TrackPoint,
  type Trips,
  type Unit,
  useLoad,
} from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { SplitView } from '@/components/layout/SplitView';
import { Segmented } from '@/components/ui/tabs';
import type { When } from '@/domain/period';
import { day } from '@/format';
import { m } from '@/paraglide/messages.js';
import { UnitPeriod } from '../period';
import { ChronologyFind, useNarrow } from './find';
import { legsOf, narrowLegs } from './list';
import { readOpen } from './open';
import { openedPane } from './openedPane';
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
  const [params, setParams] = useSearchParams();
  const view = viewOf(params.get('view'));
  const raw = params.get('open');
  const opened = readOpen(raw);
  const show = useShow(setParams);
  const [scope, setScope] = useState<Range | null>(null);
  const find = useNarrow();

  useEscapeClose(raw, show);

  const { from, to } = when.period;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new span drops the old scope
  useEffect(() => setScope(null), [from, to]);
  const oneDay = day(new Date(from)) === day(new Date(to));
  const { data: trips, reload: reloadTrips } = useLoad<Trips>(
    `/vehicles/${unit.id}/trips?from=${from}&to=${to}`,
  );
  const { data: events } = useLoad<EventPage>(
    `/events?unit=${unit.id}&from=${from}&to=${to}&pageSize=${PAGE_SIZE.period}`,
    POLL_MS.slow,
  );
  const { data: people } = useLoad<People>('/users');
  const { data: track } = useLoad<Track>(
    `/vehicles/${unit.id}/track?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  );

  const tasks = useMemo(() => (events?.events ?? []).map((r) => r.event), [events]);
  const allLegs = useMemo(() => legsOf(trips?.trips ?? [], tasks), [trips, tasks]);
  const { kind, type, who, q } = find.narrow;
  const legs = useMemo(
    () => narrowLegs(allLegs, { kind, type, who, q }, people),
    [allLegs, kind, type, who, q, people],
  );
  const kept = useMemo(() => legs.flatMap((l) => l.events), [legs]);
  const points = track?.points ?? NO_POINTS;
  const loading = !trips || !events;

  const pane = openedPane(opened, {
    raw,
    unit,
    trips: trips?.trips ?? [],
    legs: allLegs,
    points,
    people,
    me,
    show,
    onSaved: reloadTrips,
  });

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
              opened={opened}
              when={when}
              oneDay={oneDay}
              show={show}
            />
          )}
        </SplitView>
      </div>
    </>
  );
}
