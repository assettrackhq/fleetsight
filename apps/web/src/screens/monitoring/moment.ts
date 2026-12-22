// The one moment a trip's player, its sensor chart and table and the map behind the panes share,
// and what the map draws for it: the dot or the played vehicle, what the picked sensors read then,
// and where it stood.

import { useMemo, useRef } from 'react';
import type { SensorSeries, TrackPoint } from '@/api';
import { nearest } from '@/charts/svg';
import { TONES } from '@/charts/tones';
import { readout } from '@/charts/trend';
import type { EventClock } from '@/components/domain/event';
import type { Cursor, Reading } from '@/components/domain/map';
import type { Mark } from '@/components/domain/maps';
import { type Picked, usePicked } from '@/components/domain/timeline';
import { headingAt, stopsOf } from '@/components/domain/track-math';
import { convertSensor } from '@/domain/measure';
import { span, clock as timeOf } from '@/format';
import { m } from '@/paraglide/messages.js';
import { spotAt, timesOf } from '../unit/chronology/player/clock';

/** The picked sensors at the reading nearest `at`, a row each, in their chart lanes' hues. */
export function readings(
  series: SensorSeries,
  times: number[],
  picked: Picked[],
  at: number,
): Reading[] {
  const point = series.points[nearest(times, at)];
  if (!point) return [];
  const known = new Map(series.sensors.map((s) => [s.key, s]));
  return picked.flatMap((p) => {
    const sensor = known.get(p.key);
    if (!sensor) return [];
    const raw = point.values[p.key];
    const shown = typeof raw === 'number' ? convertSensor(raw, sensor.unit) : null;
    const value = readout(shown?.value, shown?.unit ?? sensor.unit, sensor.digital);
    return [{ name: sensor.label, value, tone: TONES[p.slot] }];
  });
}

export function useMoment(track: TrackPoint[], clock: EventClock, series: SensorSeries | null) {
  const [picked] = usePicked();
  const times = useMemo(() => timesOf(track), [track]);
  const seriesTimes = useMemo(() => (series?.points ?? []).map((p) => Date.parse(p.at)), [series]);
  // The stops are drawn once per track; a click reaches the clock as it is by then.
  const seek = useRef(clock.seek);
  seek.current = clock.seek;
  const stops = useMemo<Mark[]>(
    () =>
      stopsOf(track, times).map((stop) => ({
        lat: stop.lat,
        lon: stop.lon,
        tone: 'info',
        kind: 'stop',
        title: m.monitoring_tip_stop({
          duration: span(stop.to - stop.from),
          time: timeOf(new Date(stop.from).toISOString()),
        }),
        onClick: () => seek.current(stop.from),
      })),
    [track, times],
  );
  // Played, the unit itself runs along; a pointer resting on the chart does not hold it back.
  const drive = clock.driving && clock.now !== null;
  const at = drive ? clock.now : (clock.hover ?? clock.now);
  const spot = at === null ? null : spotAt(track, times, at);
  const cursor: Cursor | null =
    spot && at !== null
      ? {
          lat: spot.lat,
          lon: spot.lon,
          readings: series ? readings(series, seriesTimes, picked, at) : undefined,
          heading: drive ? headingAt(track, times, at) : undefined,
        }
      : null;
  return { cursor, stops };
}
