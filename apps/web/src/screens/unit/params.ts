// The device's own parameters beside the unit's sensors: each number or on/off one becomes one more
// sensor of the series, so the chart draws it as it draws a sensor; a text one is only read.
import type { SensorSeries } from '@/api';

/** A parameter's key among the sensors, so one named like a sensor (`satellites`) stays apart. */
export const PARAM = 'param.';

export type Param = { name: string; text: boolean; step: boolean };

/** One thing to pick: a sensor, or a parameter by its raw key; a text one has no lane. */
export type Item = { key: string; label: string; unit: string; param: boolean; text: boolean };

export function withParams(series: SensorSeries) {
  // A parameter's kind is what it was last sent as.
  const kinds = new Map<string, string>();
  // `position.valid` is the fix, a basic field, not one of the device's parameters.
  for (const p of series.points)
    for (const [k, v] of Object.entries(p.params))
      if (k !== 'position.valid') kinds.set(k, typeof v);
  const params: Param[] = [...kinds]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, kind]) => ({ name, text: kind === 'string', step: kind === 'boolean' }));
  const charted = params.filter((p) => !p.text);
  const sensors = [
    ...series.sensors,
    ...charted.map((p) => ({
      key: PARAM + p.name,
      label: p.name,
      unit: '',
      type: 'custom' as const,
      icon: 'dot' as const,
      digital: p.step,
    })),
  ];
  return {
    params,
    items: [
      ...series.sensors.map((s) => ({ ...s, param: false, text: false })),
      ...params.map((p) => ({
        key: PARAM + p.name,
        label: p.name,
        unit: '',
        param: true,
        text: p.text,
      })),
    ] satisfies Item[],
    steps: sensors.filter((s) => s.digital).map((s) => s.key),
    series: {
      sensors,
      points: series.points.map((point) => {
        const values = { ...point.values };
        for (const p of charted) {
          const v = point.params[p.name];
          if (typeof v === 'number' || typeof v === 'boolean') values[PARAM + p.name] = Number(v);
        }
        return { ...point, values };
      }),
    } satisfies SensorSeries,
  };
}
