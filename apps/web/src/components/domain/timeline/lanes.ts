// The lanes a sensor chart draws for the picked sensors: the hue is the pick's slot, the shape is
// the definition's, so any digital sensor steps and a value a message lacks is a gap.

import type { SensorSeries } from '@/api';
import { TONES } from '@/charts/tones';
import type { TrendLine } from '@/charts/trend';
import type { Picked } from './shared.js';

export function lanesOf(
  series: SensorSeries,
  picked: Picked[],
  points: SensorSeries['points'] = series.points,
): TrendLine[] {
  const known = new Map(series.sensors.map((s) => [s.key, s]));
  return picked.flatMap((p) => {
    const sensor = known.get(p.key);
    if (!sensor) return [];
    return [
      {
        key: p.key,
        label: sensor.label,
        tone: TONES[p.slot] ?? '',
        values: points.map((pt) => pt.values[p.key] ?? null),
        unit: sensor.unit,
        step: sensor.digital,
      },
    ];
  });
}
