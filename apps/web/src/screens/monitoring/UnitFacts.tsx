// The unit card's own reading of the unit: when it last spoke, and where it is.

import { SECOND_MS } from '@fleetsight-core/contract';
import { useEffect, useReducer } from 'react';
import type { Unit } from '@/api';
import { MapPin } from '@/components/icons';
import { CopyField, CopyHint } from '@/components/ui/copy';
import { Marquee } from '@/components/ui/marquee';
import { ago, atExact, clockExact, coords } from '@/format';
import { m } from '@/paraglide/messages.js';

/** When the last message came, as a time ago and the clock; the ago ticks between reloads. */
export function LastMessage({ unit }: { unit: Unit }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = window.setInterval(tick, SECOND_MS);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span
      className="tabular-nums text-label whitespace-nowrap text-muted-foreground"
      title={unit.lastSeenAt ? atExact(unit.lastSeenAt) : m.common_term_last_seen()}
    >
      {ago(unit.lastSeenAt)}
      {unit.lastSeenAt ? `, ${clockExact(unit.lastSeenAt)}` : null}
    </span>
  );
}

/** Where the unit is, as a person pastes it: "lat, lon" to five places. */
export const coordsOf = (unit: Unit) => coords(unit.position.latitude, unit.position.longitude);

/** The address, which copies as it reads; the coordinates where there is no address. */
export function Location({ unit }: { unit: Unit }) {
  const place = unit.address ?? coordsOf(unit);
  return (
    <CopyField
      text={place}
      className="mx-2 flex min-w-0 items-center gap-2 rounded-md py-1 pr-7 pl-2 text-label"
    >
      <MapPin className="size-3.5 shrink-0 text-muted-foreground" />
      <Marquee text={place} />
      <CopyHint className="absolute top-1/2 right-2 -translate-y-1/2" />
    </CopyField>
  );
}
