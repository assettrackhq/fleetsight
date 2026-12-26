// A unit's readings over a stretch that grows a day at a time as the chart's view nears either end
// of it, so its time scrolls on across days without a day picker.

import { useMemo, useRef, useState } from 'react';
import { api, type SensorSeries, type Unit } from '@/api';
import type { Span } from '@/charts/zoom';
import { seriesOf } from '@/domain/camera';
import { addDays, ofDay } from '@/domain/period';
import { day } from '@/format';

export const seriesPath = (unitId: string, s: Span) =>
  `/vehicles/${unitId}/sensors/series?from=${new Date(s.from).toISOString()}&to=${new Date(s.to).toISOString()}`;

/** Several stretches of one unit's readings as one, in time order, a reading on a seam once. */
export function merged(parts: SensorSeries[]): SensorSeries {
  const sensors = new Map(parts.flatMap((p) => p.sensors).map((s) => [s.key, s]));
  const points = [...new Map(parts.flatMap((p) => p.points).map((p) => [p.at, p])).values()];
  points.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { sensors: [...sensors.values()], points };
}

/** The local days either side of an extent, so a step across a clock change lands on midnight. */
export function neighbourSpans(extent: Span): { before: Span; after: Span } {
  const before = ofDay(addDays(day(new Date(extent.from)), -1));
  const after = ofDay(addDays(day(new Date(extent.to)), 1));
  return {
    before: { from: Date.parse(before.from), to: Date.parse(before.to) },
    after: { from: Date.parse(after.from), to: Date.parse(after.to) },
  };
}

/** The hours with readings inside `home`, or all of it when they do not make a wider stretch. */
export function fitSpan(home: Span, points: { at: string }[]): Span {
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  for (const p of points) {
    const at = Date.parse(p.at);
    if (at < home.from || at > home.to) continue;
    first = Math.min(first, at);
    last = Math.max(last, at);
  }
  return last > first ? { from: first, to: last } : home;
}

type Piece = { span: Span; series: SensorSeries };
type Failure = { span: Span; error: string };

const messageOf = (failed: unknown) => (failed instanceof Error ? failed.message : String(failed));

/**
 * `home` is the period, or the day of the last message when a period still running has none yet;
 * the chart opens there and goes no wider. `extent` is what is loaded, which `near` widens by a day
 * whenever a view comes within half its own width of an end. The caller is remounted for another
 * unit or `home`, which starts the stretch over.
 */
export function useSeriesDays(unit: Unit, home: Span, base: SensorSeries | null) {
  const [pieces, setPieces] = useState<Piece[]>([]);
  const asked = useRef(new Set<number>());
  const [failures, setFailures] = useState<Failure[]>([]);
  const lastView = useRef<Span | null>(null);
  const without = (list: Failure[], span: Span) => list.filter((f) => f.span.from !== span.from);

  const load = (span: Span) => {
    if (asked.current.has(span.from)) return;
    asked.current.add(span.from);
    api.get<SensorSeries>(seriesPath(unit.id, span)).then(
      (series) => {
        setPieces((all) => [...all, { span, series }]);
        setFailures((list) => without(list, span));
      },
      (failed: unknown) => {
        asked.current.delete(span.from);
        setFailures((list) => [...without(list, span), { span, error: messageOf(failed) }]);
      },
    );
  };

  const extent = pieces.reduce(
    (e, a) => ({ from: Math.min(e.from, a.span.from), to: Math.max(e.to, a.span.to) }),
    home,
  );
  const series = useMemo(
    () => (base ? seriesOf(unit, merged([base, ...pieces.map((p) => p.series)])) : null),
    [base, pieces, unit],
  );

  const near = (view: Span) => {
    if (!base) return;
    const seen = lastView.current;
    if (seen && seen.from === view.from && seen.to === view.to) return;
    lastView.current = view;
    const margin = (view.to - view.from) / 2;
    const { before, after } = neighbourSpans(extent);
    if (view.from - extent.from < margin) load(before);
    if (extent.to - view.to < margin && extent.to < Date.now()) load(after);
  };
  const retry = () => {
    setFailures([]);
    for (const { span } of failures) load(span);
  };

  return { extent, series, near, error: failures[0]?.error ?? null, retry };
}
