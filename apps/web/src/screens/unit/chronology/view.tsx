import type { People, Trips } from '@/api';
import { DayHead } from '@/components/domain/modules/parts.js';
import { periodText } from '@/components/domain/PeriodField';
import { Route } from '@/components/icons';
import { Card } from '@/components/ui/card';
import { EmptyState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { ScrollArea } from '@/components/ui/scroll';
import type { When } from '@/domain/period';
import { m } from '@/paraglide/messages.js';
import type { Leg } from './list';
import type { Opened } from './open';
import { DayLegs } from './render';
import type { Show } from './show';

/** The chronology as a list: the day's sums above, a row per leg below. */
export function ChronologyList({
  trips,
  legs,
  loading,
  people,
  opened,
  when,
  oneDay,
  show,
}: {
  trips: Trips | null;
  legs: Leg[];
  loading: boolean;
  people: People | null;
  opened: Opened | null;
  when: When;
  oneDay: boolean;
  show: Show;
}) {
  return (
    <Card className="flex h-full min-h-0 flex-col overflow-hidden">
      {trips?.trips.length ? (
        <DayHead
          ymd={when.ymd}
          title={oneDay ? undefined : periodText(when.period)}
          trips={trips.trips}
        />
      ) : null}
      <ScrollArea className="flex-1">
        <Rows
          trips={trips}
          legs={legs}
          loading={loading}
          people={people}
          opened={opened}
          show={show}
        />
      </ScrollArea>
    </Card>
  );
}

function Rows({
  trips,
  legs,
  loading,
  people,
  opened,
  show,
}: {
  trips: Trips | null;
  legs: Leg[];
  loading: boolean;
  people: People | null;
  opened: Opened | null;
  show: Show;
}) {
  if (loading) return <Skeletons n={6} className={ROW_SKELETON} />;
  if (legs.length === 0)
    return <EmptyState icon={<Route />} title={m.common_empty_nothing_in_period()} />;
  return (
    <DayLegs
      legs={legs}
      people={people}
      trip={
        opened?.kind === 'trip' ? (trips?.trips.find((t) => t.begin === opened.id) ?? null) : null
      }
      onTrip={(t) => show(t ? { kind: 'trip', id: t.begin } : null)}
      event={opened?.kind === 'task' ? opened.id : null}
      onEvent={(id) => show({ kind: 'task', id })}
      stop={opened?.kind === 'stop' ? opened.at : null}
      onStop={(key) => show({ kind: 'stop', at: key })}
    />
  );
}
