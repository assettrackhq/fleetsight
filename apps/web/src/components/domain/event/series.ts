// The sensor series around an event and the stretch of it shown: what the charts, the map and the
// messages of the footage all read.
import { useState } from 'react';
import { type MediaRow, type Message, type SensorSeries, useLoad } from '@/api';
import type { Span } from '@/components/domain/timeline';
import { CONTEXT_MS, type Fix, type FootageSource, OUTER_MS } from './window';

/**
 * The series over the outer stretch, unless the source brought its own, and the window on it:
 * `home` is where the window opens and goes back to, the event or the trip and a little around it.
 */
export function useSeries(source: FootageSource) {
  const base = source.window;
  const outer = { from: base.from - OUTER_MS, to: base.to + OUTER_MS };
  const home = { from: base.from - CONTEXT_MS, to: base.to + CONTEXT_MS };
  const [kept, setKept] = useState({ home, span: home });
  const span = spanFor(home, kept);
  const setSpan = (next: Span) => setKept({ home, span: next });
  const { data: fetched } = useLoad<SensorSeries>(
    source.series === undefined && source.vehicleId
      ? `/vehicles/${source.vehicleId}/sensors/series?from=${new Date(outer.from).toISOString()}&to=${new Date(outer.to).toISOString()}`
      : null,
  );
  const series = source.series === undefined ? fetched : source.series;
  return { series, outer, home, span, setSpan };
}

/** The view stays on the stretch a person chose while it is the same window, and goes back home. */
export function spanFor(home: Span, kept: { home: Span; span: Span }): Span {
  return kept.home.from === home.from && kept.home.to === home.to ? kept.span : home;
}

/**
 * A series point as a track fix: where, when, and the speed there; none without a fix, nor at 0,0,
 * where a camera that lost its fix used to report one.
 */
export const fixOfPoint = (p: SensorSeries['points'][number]) =>
  p.position && (p.position.latitude !== 0 || p.position.longitude !== 0)
    ? [{ at: p.at, position: { ...p.position, speed: p.values.speed ?? 0 } }]
    : [];

/** The path drawn is the window's, from the series once it is in; the messages until then. */
export function trackOf(
  series: SensorSeries | null | undefined,
  rows: Message[] | null,
  span: Span,
): Fix[] {
  if (!series)
    return (rows ?? []).flatMap((row) =>
      row.position && row.params['position.valid'] === true && within(row.timestamp, span)
        ? [{ at: row.timestamp, position: row.position }]
        : [],
    );
  return series.points.filter((p) => within(p.at, span)).flatMap(fixOfPoint);
}

const within = (at: string, span: Span) => {
  const t = Date.parse(at);
  return t >= span.from && t <= span.to;
};

/** A camera recorded twice is still one camera: one chip, one tile, its clips in turn. */
export const laneOf = (c: Pick<MediaRow, 'id' | 'channel'>) =>
  c.channel === null ? c.id : `ch${c.channel}`;

/** From the first clip's start to the last one's end. */
export function clipSpan(clips: Pick<MediaRow, 'startedAt' | 'durationMs'>[]): Span | null {
  if (clips.length === 0) return null;
  return {
    from: Math.min(...clips.map((c) => Date.parse(c.startedAt))),
    to: Math.max(...clips.map((c) => Date.parse(c.startedAt) + c.durationMs)),
  };
}
