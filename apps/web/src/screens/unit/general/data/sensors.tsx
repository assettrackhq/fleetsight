// Sensors: the unit's latest readings, any of them, as a list; or one sensor's readings over the
// card's span as a number, a line or bars. Across many units, the latest readings a row a unit.

import {
  LoadMore,
  type ReportResult,
  type SensorSeries,
  type Sensors,
  type UnitSensors,
  type Units,
  useInfinite,
  useLoad,
  type Widget,
} from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { SensorValue } from '@/components/domain/sensors/look';
import { Dial, Sigma } from '@/components/icons';
import { EmptyState, ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { PickRow } from '@/components/ui/setting-rows';
import { type Column, DataTable } from '@/components/ui/table';
import { day, isoWeek } from '@/format';
import { m } from '@/paraglide/messages.js';
import { ChartBody } from './custom';
import { AGG_NAME, charted } from './custom-panel';
import { Items } from './items';
import {
  type BodyProps,
  type ExtraProps,
  type Field,
  picked,
  type Scope,
  type Source,
  unitsQuery,
} from './model';
import type { Run } from './number';

/** One unit's latest readings, or each of many units'; the other is not asked. */
function useSensors(scope: Scope) {
  const { unit } = scope;
  const one = useLoad<Sensors>(unit ? `/vehicles/${unit.id}/sensors` : null, POLL_MS.steady).data;
  const many = useLoad<UnitSensors>(
    unit ? null : `/sensors?${unitsQuery(scope)}`,
    POLL_MS.steady,
  ).data;
  return { one, many };
}

const NO_FIELDS: Field[] = [];

function useFields(scope: Scope): Field[] {
  const { one, many } = useSensors(scope);
  // Every unit reports the same sensors, so the first that has any names them.
  const sensors = one?.sensors ?? many?.units.find((u) => u.sensors.length)?.sensors;
  return sensors?.map((s) => ({ key: s.key, label: s.label })) ?? NO_FIELDS;
}

const bucketOf = (at: string, time: string) => {
  const ymd = day(new Date(at));
  return time === 'week' ? isoWeek(ymd) : time === 'month' ? ymd.slice(0, 7) : ymd;
};

function measured(agg: string, values: number[]): number {
  const sum = values.reduce((a, b) => a + b, 0);
  const value =
    agg === 'count'
      ? values.length
      : agg === 'sum'
        ? sum
        : agg === 'max'
          ? Math.max(...values)
          : agg === 'min'
            ? Math.min(...values)
            : sum / values.length;
  return Math.round(value * 10) / 10;
}

/**
 * A sensor widget's answer, worked out here: the report engine has no sensor readings. Its
 * measure's field names the sensor (the first one when none is named), its group the bucket.
 */
export function sensorAnswer(series: SensorSeries, widget: Widget): ReportResult {
  const metric = widget.query?.metrics?.[0];
  const agg = metric?.agg ?? 'avg';
  const sensor = series.sensors.find((s) => s.key === metric?.field) ?? series.sensors[0];
  const by = widget.query?.groupBy?.[0];
  const time = by ? (by.granularity ?? 'day') : null;
  const all: number[] = [];
  const buckets = new Map<string, number[]>();
  for (const point of series.points) {
    const value = sensor ? point.values[sensor.key] : undefined;
    if (typeof value !== 'number') continue;
    all.push(value);
    if (!time) continue;
    const key = bucketOf(point.at, time);
    buckets.set(key, [...(buckets.get(key) ?? []), value]);
  }
  const unit = agg === 'count' ? m.unit_term_readings() : (sensor?.unit ?? '');
  const rows = [...buckets]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, values]) => ({ day: key, value: measured(agg, values) }));
  return {
    columns: [
      ...(time ? [{ key: 'day', label: m.common_term_day() }] : []),
      { key: 'value', label: unit, align: 'right' as const },
    ],
    rows: time ? rows : all.length ? [{ value: measured(agg, all) }] : [],
    totals: all.length ? { value: measured(agg, all) } : null,
    ranAt: '',
  };
}

/** A sensor widget answered over a period, the way `useRun` answers a report's. */
const useSensorRun: Run = (widget, scope, period) => {
  const { data, error } = useLoad<SensorSeries>(
    widget && period && scope.unitIds[0]
      ? `/vehicles/${scope.unitIds[0]}/sensors/series?from=${period.from}&to=${period.to}`
      : null,
  );
  const ran =
    widget && data ? { id: 'one', view: widget.view, answer: sensorAnswer(data, widget) } : null;
  return { ran, failed: error };
};

/** Which sensor, and what of its readings. */
function SensorRows({ scope, config, onChange }: ExtraProps) {
  const sensors = useFields(scope);
  const widget = config.widget ?? CHART;
  const metric = widget.query?.metrics?.[0];
  const set = (patch: { field?: string; agg?: string }) => {
    const field = patch.field ?? metric?.field ?? '';
    const agg = patch.agg ?? metric?.agg ?? 'avg';
    const name = sensors.find((s) => s.key === field)?.label ?? m.common_term_sensor();
    onChange({ ...config, widget: sensorOf(field, agg, name, widget) });
  };
  return (
    <>
      <PickRow
        icon={Dial}
        label={m.common_term_sensor()}
        value={metric?.field || sensors[0]?.key || ''}
        options={sensors.map((s) => ({ value: s.key, label: s.label }))}
        onChange={(field) => set({ field })}
      />
      <PickRow
        icon={Sigma}
        label={m.unit_field_measure()}
        value={metric?.agg ?? 'avg'}
        options={['avg', 'max', 'min', 'sum', 'count'].map((agg) => ({
          value: agg,
          label: AGG_NAME[agg] ?? agg,
        }))}
        onChange={(agg) => set({ agg })}
      />
    </>
  );
}

/** A sensor's question; `over` keeps the grouping of the one it replaces. */
const sensorOf = (field: string, agg: string, name: string, over?: Widget): Widget => ({
  title:
    agg === 'count'
      ? m.unit_text_sensor_readings({ name })
      : m.unit_text_agg_of({ agg: AGG_NAME[agg] ?? agg, field: name.toLowerCase() }),
  layout: { x: 0, y: 0, w: 3, h: 2 },
  query: {
    source: 'sensors',
    window: { from: '', to: '' },
    metrics: [{ field, agg, as: 'value', label: name, align: 'right' }],
    ...(over?.query?.groupBy ? { groupBy: over.query.groupBy, sort: over.query.sort } : {}),
  },
  view: { kind: 'number', field: 'value' },
});

/** The first sensor's average until another is picked. */
const CHART = sensorOf('', 'avg', m.common_term_sensor());

type Latest = UnitSensors['units'][number];

/** The latest readings a row a unit, the picked sensors across. */
function ManyBody({ scope, config }: BodyProps) {
  const {
    items: many,
    total,
    more,
  } = useInfinite<Latest>(`/sensors?${unitsQuery(scope)}`, 'units', POLL_MS.steady);
  const fields = useFields(scope);
  const { data: fleet } = useLoad<Units>('/vehicles', POLL_MS.steady);
  if (!many) return <Skeletons n={3} className={ROW_SKELETON} />;
  const name = (id: string) => fleet?.vehicles.find((u) => u.id === id)?.name ?? id;
  const value = (row: Latest, key: string) => row.sensors.find((s) => s.key === key)?.value;
  const columns: Column<Latest & { id: string }>[] = [
    {
      key: 'unit',
      header: m.common_term_unit(),
      cell: (r) => name(r.unitId),
      sort: (r) => name(r.unitId),
    },
    ...picked(fields, config.fields).map((f) => ({
      key: f.key,
      header: f.label,
      cell: (r: Latest) => value(r, f.key) ?? '—',
      sort: (r: Latest) => value(r, f.key) ?? null,
    })),
  ];
  return (
    <DataTable
      dense
      height="h-full"
      rows={many.map((u) => ({ ...u, id: u.unitId }))}
      columns={columns}
      after={<LoadMore key={many.length} onMore={more} done={many.length >= total} />}
    />
  );
}

function Body(props: BodyProps) {
  const sensors = useSensors(props.scope).one;
  if (charted(props.config.show)) return <ChartBody {...props} use={useSensorRun} />;
  if (!props.scope.unit || props.config.show === 'table')
    return <ManyBody {...props} scope={{ ...props.scope, unit: undefined }} />;
  if (!sensors) return <Skeletons n={3} className={ROW_SKELETON} />;
  if (sensors.sensors.length === 0)
    return <EmptyState title={m.common_empty_no_sensor_readings()} />;
  const items = picked(sensors.sensors, props.config.fields).map((s) => ({
    key: s.key,
    label: s.label,
    value: <SensorValue reading={s} />,
  }));
  return <Items items={items} />;
}

export const SENSORS: Source = {
  key: 'sensors',
  label: m.common_term_sensors(),
  icon: Dial,
  shows: ['list', 'table', 'number', 'line', 'bars'],
  // A sensor's chart reads one unit's series; across many, the latest readings only.
  many: ['table'],
  defaults: { show: 'list', fields: [], only: {} },
  size: { w: 3, h: 2 },
  flush: (show) => show === 'list' || show === 'table',
  useFields,
  Body,
  chart: CHART,
  Extra: SensorRows,
};
