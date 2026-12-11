// A unit's readings over a stretch that grows a day at a time as the chart's view nears either end
// of it, so its time scrolls on across days without a day picker.

import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type SensorSeries, type Unit, useLoad } from '@/api';
import type { Span } from '@/charts/zoom';
import { ofDay } from '@/domain/period';
import { DAY_MS } from '@/domain/time';
import { day } from '@/format';

const pathOf = (unitId: string, s: Span) =>
  `/vehicles/${unitId}/sensors/series?from=${new Date(s.from).toISOString()}&to=${new Date(s.to).toISOString()}`;

/** Several stretches of one unit's readings as one, in time order, a reading on a seam once. */
export function merged(parts: SensorSeries[]): SensorSeries {
  const sensors = new Map(parts.flatMap((p) => p.sensors).map((s) => [s.key, s]));
  const points = [...new Map(parts.flatMap((p) => p.points).map((p) => [p.at, p])).values()];
  points.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { sensors: [...sensors.values()], points };
}

/**
 * `home` is the period, or the day of the last message when a period still running has none yet;
 * the chart opens there and goes no wider. `extent` is what is loaded, which `near` widens by a day
 * whenever a view comes within half its own width of an end.
 */
export function useSeriesDays(unit: Unit, period: Span) {
  const { data: first } = useLoad<SensorSeries>(pathOf(unit.id, period));
  const last = unit.lastSeenAt ? Date.parse(unit.lastSeenAt) : null;
  const back =
    first?.points.length === 0 && period.to >= Date.now() && last !== null && last < period.from;
  const lastDay = back && last !== null ? ofDay(day(new Date(last))) : null;
  const home = lastDay ? { from: Date.parse(lastDay.from), to: Date.parse(lastDay.to) } : period;
  const { data: own } = useLoad<SensorSeries>(lastDay ? pathOf(unit.id, home) : null);
  const base = lastDay ? own : first;

  const [added, setAdded] = useState<{ span: Span; series: SensorSeries }[]>([]);
  const asked = useRef(new Set<number>());
  const key = `${unit.id} ${home.from} ${home.to}`;
  const current = useRef(key);
  current.current = key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another unit or period starts over
  useEffect(() => {
    setAdded([]);
    asked.current.clear();
  }, [key]);

  const extent = added.reduce(
    (e, a) => ({ from: Math.min(e.from, a.span.from), to: Math.max(e.to, a.span.to) }),
    home,
  );
  const series = useMemo(
    () => (base ? merged([base, ...added.map((a) => a.series)]) : null),
    [base, added],
  );

  const load = (span: Span) => {
    if (asked.current.has(span.from)) return;
    asked.current.add(span.from);
    const asking = key;
    api.get<SensorSeries>(pathOf(unit.id, span)).then(
      (got) => {
        if (current.current === asking) setAdded((all) => [...all, { span, series: got }]);
      },
      // Asked again on the next move of the view.
      () => asked.current.delete(span.from),
    );
  };
  const near = (view: Span) => {
    const margin = (view.to - view.from) / 2;
    if (view.from - extent.from < margin) load({ from: extent.from - DAY_MS, to: extent.from });
    if (extent.to - view.to < margin && extent.to < Date.now())
      load({ from: extent.to, to: extent.to + DAY_MS });
  };
  return { home, extent, series, base, near };
}
