// What a module adds to the unit's Info pane, as one fold of facts there. A module offers it in the
// registry as `info`; the Info pane shows every one it finds, so a new module brings its own.

import type { ReactNode } from 'react';
import { type Trips, type Unit, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { Loading } from '@/components/domain/modules/parts.js';
import type { Icon } from '@/components/icons';
import { Fact } from '@/components/ui/card';
import { Problem } from '@/components/ui/notice';
import { ofDay } from '@/domain/period';
import { todayYmd } from '@/domain/time';
import { m } from '@/paraglide/messages.js';
import { TRIP_CHIPS } from '../chips.js';

export interface InfoPart {
  title: string;
  Body: (props: { unit: Unit }) => ReactNode;
}

/** A fact's name with its line icon in front, as the card's chips draw the same sums. */
const named = (Glyph: Icon, label: string) => (
  <span>
    {/* A box of its own on the text's line, so the name keeps the row's baseline. */}
    <span className="mr-1.5 inline-flex size-3.5 align-[-2px] text-muted-foreground">
      <Glyph className="size-3.5" />
    </span>
    {label}
  </span>
);

/** Today's driving at a glance: the trip chips a card can show, all of them. */
function TripsToday({ unit }: { unit: Unit }) {
  const today = ofDay(todayYmd());
  const { data, error } = useLoad<Trips>(
    `/vehicles/${unit.id}/trips?from=${today.from}&to=${today.to}`,
    POLL_MS.slow,
  );
  if (!data)
    return error ? (
      <div className="px-4 py-2">
        <Problem error={error} />
      </div>
    ) : (
      <Loading n={5} />
    );
  return (
    <>
      {error ? (
        <div className="px-4 py-2">
          <Problem error={error} />
        </div>
      ) : null}
      <dl className="text-body">
        {TRIP_CHIPS.map((chip) => {
          const value = chip.read({ unit, trips: data.trips }) ?? '—';
          return (
            <Fact
              key={chip.key}
              label={chip.icon ? named(chip.icon, chip.label) : chip.label}
              value={value}
              copy={value === '—' ? undefined : value}
            />
          );
        })}
      </dl>
    </>
  );
}

export const TRIPS_INFO: InfoPart = { title: m.monitoring_title_trips_today(), Body: TripsToday };
