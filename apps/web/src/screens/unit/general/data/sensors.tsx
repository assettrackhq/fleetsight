// Sensors: the unit's latest readings, any of them, as a list; or one sensor's readings over the
// card's span as a number, a line or bars. Across many units, the latest readings a row a unit.

import { useEffect, useState } from 'react';
import {
  api,
  LoadMore,
  type ReportResult,
  type Sensor,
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
import { Problem } from '@/components/ui/notice';
import { PickRow } from '@/components/ui/setting-rows';
import { type Column, DataTable } from '@/components/ui/table';
import { sensorsOf, seriesOf } from '@/domain/camera';
import { convertSensor, sensorText } from '@/domain/measure';
import type { Period } from '@/domain/period';
import { day, isoWeek, sensorUnit } from '@/format';
import { m } from '@/paraglide/messages.js';
import { seriesPath } from '../../series-days';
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

const NO_FIELDS: Field[] = [];

/** The union of the sensors the loaded units report, each key under its first name. */
function fieldsOf(units: { sensors: Sensor[] }[]): Field[] {
  const seen = new Map<string, Field>();
  for (const unit of units) {
    for (const sensor of unit.sensors) {
      if (!seen.has(sensor.key)) seen.set(sensor.key, { key: sensor.key, label: sensor.label });
    }
  }
  return seen.size ? [...seen.values()] : NO_FIELDS;
}

function useFields(scope: Scope): Field[] {
  const { unit } = scope;
  const one = useLoad<Sensors>(unit ? `/vehicles/${unit.id}/sensors` : null, POLL_MS.steady).data;
  const many = useLoad<UnitSensors>(
    unit ? null : `/sensors?${unitsQuery(scope)}`,
    POLL_MS.steady,
  ).data;
  if (one) {
    const shown = new Set(sensorsOf(unit, one.sensors).map((s) => s.key));
    return fieldsOf([one]).map((f) => (shown.has(f.key) ? f : { ...f, hidden: true }));
  }
  return many ? fieldsOf(many.units) : NO_FIELDS;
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

const timeLabel = (time: string) =>
  time === 'week'
    ? m.common_term_week()
    : time === 'month'
      ? m.common_term_month()
      : m.common_term_day();

/**
 * A sensor widget's answer, worked out here: the report engine has no sensor readings. Its
 * measure's field names the sensor (the first one when none is named), its group the bucket.
 */
export function sensorAnswer(series: SensorSeries, widget: Widget): ReportResult {
  const metric = widget.query?.metrics?.[0];
  const agg = metric?.agg ?? 'avg';
  const named = metric?.field;
  // A named sensor that is gone from this unit is missing, not another sensor in its place.
  const sensor = named ? series.sensors.find((s) => s.key === named) : series.sensors[0];
  const valueKey = metric?.as ?? widget.view.field ?? 'value';
  const by = widget.query?.groupBy?.[0];
  const time = by ? (by.granularity ?? 'day') : null;
  const all: number[] = [];
  const buckets = new Map<string, number[]>();
  for (const point of series.points) {
    const raw = sensor ? point.values[sensor.key] : undefined;
    if (typeof raw !== 'number') continue;
    const value = sensor ? convertSensor(raw, sensor.unit).value : raw;
    all.push(value);
    if (!time) continue;
    const key = bucketOf(point.at, time);
    buckets.set(key, [...(buckets.get(key) ?? []), value]);
  }
  const unit = agg === 'count' ? m.unit_term_readings() : sensor ? sensorUnit(sensor.unit) : '';
  const rows = [...buckets]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, values]) => ({ day: key, [valueKey]: measured(agg, values) }));
  return {
    columns: [
      ...(time ? [{ key: 'day', label: timeLabel(time) }] : []),
      { key: valueKey, label: unit, align: 'right' as const },
    ],
    rows: time ? rows : all.length ? [{ [valueKey]: measured(agg, all) }] : [],
    totals: all.length ? { [valueKey]: measured(agg, all) } : null,
    ranAt: '',
    credits: [],
  };
}

/** The one unit a chart may plot: exactly one unit id and no group (every unit is none named). */
export function chartUnit(scope: Scope): string | null {
  if (scope.groupIds?.length || scope.unitIds.length !== 1) return null;
  return scope.unitIds[0] ?? null;
}

/** The period's instants as they are: the server reads a bare day as UTC midnight. */
export const periodSeries = (unit: string, period: Period) =>
  seriesPath(unit, { from: Date.parse(period.from), to: Date.parse(period.to) });

/** A sensor widget answered over a period, the way `useRun` answers a report's. */
const useSensorRun: Run = (widget, scope, period) => {
  const unit = chartUnit(scope);
  const [done, setDone] = useState<{ key: string; series: SensorSeries } | null>(null);
  const [failure, setFailure] = useState<{ key: string; failed: string } | null>(null);
  const asked =
    widget && period && unit ? JSON.stringify([unit, widget.query, widget.view, period]) : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: asked stands for the widget and period
  useEffect(() => {
    if (!asked || !widget || !period || !unit) return;
    let live = true;
    api.get<SensorSeries>(periodSeries(unit, period)).then(
      (series) => {
        if (!live) return;
        setDone({ key: asked, series });
        setFailure(null);
      },
      (e: unknown) => {
        if (!live) return;
        setDone(null);
        setFailure({
          key: asked,
          failed: e instanceof Error ? e.message : m.unit_error_not_answered(),
        });
      },
    );
    return () => {
      live = false;
    };
  }, [asked]);

  const series = asked && done?.key === asked ? seriesOf(scope.unit, done.series) : null;
  const failed = asked && failure?.key === asked ? failure.failed : null;
  const ran =
    widget && series
      ? { id: 'one', view: widget.view, answer: sensorAnswer(series, widget) }
      : null;
  return { ran, failed };
};

/** Which sensor, and what of its readings. */
function SensorRows({ scope, config, onChange }: ExtraProps) {
  const sensors = useFields(scope).filter((s) => !s.hidden);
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
    error,
    more,
  } = useInfinite<Latest>(`/sensors?${unitsQuery(scope)}`, 'units', POLL_MS.steady);
  const fields = fieldsOf(many ?? []);
  const { data: fleet } = useLoad<Units>('/vehicles', POLL_MS.steady);
  if (!many)
    return error ? <Problem error={error} /> : <Skeletons n={3} className={ROW_SKELETON} />;
  const unitOf = (id: string) => fleet?.vehicles.find((u) => u.id === id);
  const name = (id: string) => unitOf(id)?.name ?? id;
  const sensorOf = (row: Latest, key: string) =>
    sensorsOf(unitOf(row.unitId), row.sensors).find((s) => s.key === key);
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
      cell: (r: Latest) => {
        const sensor = sensorOf(r, f.key);
        if (!sensor) return '—';
        return sensor.state ?? sensorText(sensor.raw, sensor.unit, sensor.value, sensor.type);
      },
      sort: (r: Latest) => sensorOf(r, f.key)?.raw ?? null,
    })),
  ];
  return (
    <>
      <Problem error={error} />
      <DataTable
        height="h-full"
        rows={many.map((u) => ({ ...u, id: u.unitId }))}
        columns={columns}
        empty={<EmptyState icon={<Dial />} title={m.common_empty_no_sensor_readings()} />}
        after={<LoadMore key={many.length} onMore={more} done={many.length >= total} />}
      />
    </>
  );
}

/** One unit's latest readings as a list. */
function OneBody({ scope, config }: BodyProps) {
  const unit = scope.unit;
  const { data: sensors, error } = useLoad<Sensors>(
    unit ? `/vehicles/${unit.id}/sensors` : null,
    POLL_MS.steady,
  );
  if (error) return <Problem error={error} />;
  if (!sensors) return unit ? <Skeletons n={3} className={ROW_SKELETON} /> : null;
  const shown = sensorsOf(unit, sensors.sensors);
  if (shown.length === 0) return <EmptyState title={m.common_empty_no_sensor_readings()} />;
  const items = picked(shown, config.fields).map((s) => ({
    key: s.key,
    label: s.label,
    value: <SensorValue reading={s} />,
  }));
  return <Items items={items} />;
}

function Body(props: BodyProps) {
  if (charted(props.config.show) && chartUnit(props.scope))
    return <ChartBody {...props} use={useSensorRun} />;
  if (!props.scope.unit || props.config.show === 'table' || charted(props.config.show))
    return <ManyBody {...props} scope={{ ...props.scope, unit: undefined }} />;
  return <OneBody {...props} />;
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
