// The demo's answer to one report question: shaped from the spec itself (the same columns,
// plausible numbers, stable per key) rather than from rows, and narrowed to the units asked about.
import type { ReportResult, ReportSpec, SpecCondition, Unit, Widget } from '@/api';
import { hasCamera } from '@/domain/camera';
import { isoWeek } from '@/format';
import { catalog, columnsOf } from '../fields';
import { DAY, TYPES, unitGroups, units, ymd } from '../fixtures';
import { placesOf } from '../hotspots';
import { matchEvents } from '../query';

/** Stable from the key, so a widget keeps its numbers across runs instead of flickering. */
function hashed(key: string): number {
  let sum = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    sum ^= key.charCodeAt(i);
    sum = Math.imul(sum, 16777619);
  }
  return (sum >>> 0) / 4294967295;
}

const fieldsOf = (source: string) =>
  catalog.sources.find((one) => one.source === source)?.fields ?? [];

const labelOf = (source: string, key: string) =>
  fieldsOf(source).find((one) => one.key === key)?.label ?? key;

const days = (from: string, to: string): string[] => {
  const begin = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(begin) || !Number.isFinite(end) || end < begin) return [ymd(0)];
  const out: string[] = [];
  for (let at = begin; at <= end && out.length < 366; at += DAY)
    out.push(new Date(at).toISOString().slice(0, 10));
  return out;
};

/** What a grouping's own column holds: the days, weeks or months of the window, the fleet, the event types. */
function values(
  field: string,
  from: string,
  to: string,
  granularity: string | undefined,
  fleet: Unit[],
): (string | number)[] {
  if (field === 'day' || field.endsWith('At') || field === 'at') {
    const all = days(from, to);
    if (granularity === 'week') return [...new Set(all.map(isoWeek))];
    if (granularity === 'month') return [...new Set(all.map((d) => d.slice(0, 7)))];
    return all;
  }
  if (field === 'unit' || field === 'unitId') return fleet.map((one) => one.name);
  if (field === 'unitGroup')
    return unitGroups
      .filter((group) => fleet.some((one) => group.unitIds.includes(one.id)))
      .map((group) => group.name);
  if (field === 'plate') return fleet.map((one) => one.plate);
  if (field === 'type') return TYPES.slice(0, 5);
  if (field === 'kind') return ['trip', 'idle'];
  if (field === 'status') return ['new', 'in_review', 'done'];
  if (field === 'source') return ['event', 'live', 'sd'];
  if (field === 'sd') return ['ok', 'failing', 'missing'];
  return ['All'];
}

/** A filter as the server takes it: the contract's flat list, or the tree a widget may hold. */
type Filter = SpecCondition | { all: Filter[] } | { any: Filter[] };

/** Whether a filter lets an event type through, as the server reads it; other fields let all through. */
function admits(node: Filter, type: string): boolean {
  if ('all' in node) return node.all.every((one) => admits(one, type));
  if ('any' in node) return node.any.some((one) => admits(one, type));
  const { field, op, value } = node;
  if (field !== 'type') return true;
  if (op === 'in') return Array.isArray(value) && value.includes(type);
  if (op === 'contains') return type.toLowerCase().includes(String(value ?? '').toLowerCase());
  if (op === '!=') return type !== value;
  return op === '=' && type === value;
}

/** The places a report is about, counted as the demo map counts them. */
function placesIn({ window, filter = [] }: ReportSpec, fleet: Unit[]): Map<string, number> {
  const rows = matchEvents(new URLSearchParams({ from: window.from, to: window.to })).filter(
    ({ event }) =>
      fleet.some((one) => one.id === event.vehicleId) &&
      filter.every((one) => admits(one, event.type)),
  );
  return new Map(placesOf(rows).map((one) => [one.name, one.events]));
}

/**
 * A number in the register the aggregate and the field suggest: a count, or a sum of a whole-number
 * field, is whole; an average is not. `part` is the share of the fleet asked about, which a total
 * over the fleet shrinks with.
 */
function amount(key: string, agg: string, whole: boolean, part = 1): number {
  const roll = hashed(key);
  if (agg === 'count' || agg === 'countDistinct')
    return Math.max(1, Math.round((1 + roll * 40) * part));
  if (agg === 'share') return Math.round(roll * 1000) / 10;
  if (agg === 'avg' || agg === 'min' || agg === 'max')
    return whole ? Math.round(roll * 90) : Math.round(roll * 900) / 10;
  return whole ? Math.round(roll * 400 * part) : Math.round(roll * 4000 * part) / 10;
}

/**
 * A camera's hours online on one day of a unit-by-day grid: most cameras record a working day, about
 * one in eight has gone silent for its last days, and one in five drops out now and then.
 */
function online(unit: string, day: number, of: number): number {
  const kind = hashed(`online:${unit}`);
  const roll = hashed(`online:${unit}:${day}`);
  if (kind < 0.12 && day >= of - 1 - Math.floor(kind * 30)) return 0;
  if (kind < 0.32 && roll < 0.3) return roll < 0.1 ? 0 : Math.round(roll * 150) / 10;
  return Math.round((9 + roll * 5) * 10) / 10;
}

const stampOf = (day: string, minute: number) =>
  `${day} ${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** The trips and idle spans a lane chart reads: a working day per unit, stable per unit and day. */
function spans(fleet: Unit[], from: string, to: string): ReportResult {
  const rows: Record<string, string | number>[] = [];
  /// Nothing has been driven after now, so today's lanes end where the clock is.
  const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const push = (unit: Unit, kind: string, began: string, ended: string) => {
    if (began < now) rows.push({ unit: unit.name, kind, began, ended: ended < now ? ended : now });
  };
  for (const day of days(from, to).slice(-7)) {
    for (const unit of fleet) {
      let minute = 300 + Math.round(hashed(`${unit.id}:${day}:start`) * 180);
      for (let leg = 0; leg < 6 && minute < 20 * 60; leg += 1) {
        const roll = hashed(`${unit.id}:${day}:${leg}`);
        if (leg === 0 && roll < 0.1) break;
        const drive = 25 + Math.round(roll * 110);
        push(unit, 'trip', stampOf(day, minute), stampOf(day, minute + drive));
        minute += drive;
        const idle = 5 + Math.round(roll * 25);
        push(unit, 'idle', stampOf(day, minute), stampOf(day, minute + idle));
        minute += idle + 20 + Math.round(hashed(`${unit.id}:${day}:${leg}:gap`) * 90);
      }
    }
  }
  return {
    columns: ['unit', 'kind', 'began', 'ended'].map((key) => ({
      key,
      label: labelOf('trips', key),
    })),
    rows,
    totals: null,
    ranAt: new Date().toISOString(),
    credits: [],
  };
}

/** Over the units a scope means: null is every unit, an empty list none. */
export function answer(spec: ReportSpec, unitIds: string[] | null = null): ReportResult {
  const fleet = units.filter(
    (one) => (!unitIds || unitIds.includes(one.id)) && (spec.source !== 'health' || hasCamera(one)),
  );
  const from = spec.window.from;
  const to = spec.window.to;
  if (spec.source === 'trips' && !spec.groupBy?.length && spec.columns?.includes('began'))
    return spans(fleet, from, to);
  const groups = spec.groupBy ?? [];
  const metrics = spec.metrics ?? [];

  const columns = [
    ...groups.map((one) => ({ key: one.field, label: labelOf(spec.source, one.field) })),
    ...metrics.map((one) => {
      const key = one.as ?? one.field;
      const shape =
        columnsOf[spec.source]?.[key]?.shape ??
        columnsOf[spec.source]?.[one.field]?.shape ??
        fieldsOf(spec.source).find((field) => field.key === one.field)?.shape;
      return {
        key,
        label: one.label ?? labelOf(spec.source, one.field),
        align: 'right' as const,
        ...(shape ? { shape } : {}),
      };
    }),
  ];

  const first = groups[0];
  const places = placesIn(spec, fleet);
  const spreadOf = ({ field, granularity }: { field: string; granularity?: string }) =>
    field === 'place' ? [...places.keys()] : values(field, from, to, granularity, fleet);
  const spread = first ? spreadOf(first) : ['All'];
  const perUnit = groups.some((one) => ['unit', 'unitId', 'plate'].includes(one.field));
  const part = perUnit ? 1 : fleet.length / units.length;
  const wholes = new Set(
    fieldsOf(spec.source)
      .filter((one) => one.shape === 'int')
      .map((one) => one.key),
  );
  const second = groups[1];
  const rows = (first ? spread : [null]).flatMap((head) => {
    const all = second ? spreadOf(second) : [null];
    /// A grid of unit by day wants every day; any other second level is a handful of bands.
    const inner = second?.field === 'day' ? all : all.slice(0, 4);
    return inner.map((tail) => {
      const row: Record<string, string | number> = {};
      if (first && head !== null) row[first.field] = head;
      if (second && tail !== null) row[second.field] = tail;
      for (const metric of metrics) {
        const key = metric.as ?? metric.field;
        const unitCount =
          metric.agg === 'countDistinct' && ['unit', 'unitId', 'plate'].includes(metric.field);
        const counts =
          metric.agg === 'count' || (metric.field === 'events' && metric.agg === 'sum');
        const counted =
          first?.field === 'place' && !second && !metric.where && counts
            ? places.get(String(head))
            : undefined;
        row[key] =
          counted ??
          (spec.source === 'health' && metric.field === 'onlineHours' && tail !== null
            ? online(String(head), (all as unknown[]).indexOf(tail), all.length)
            : unitCount && !perUnit
              ? fleet.length
              : amount(
                  `${spec.source}:${key}:${metric.agg}:${head}:${tail}`,
                  metric.agg,
                  wholes.has(metric.field),
                  part,
                ));
      }
      return row;
    });
  });

  const totals: Record<string, string | number> = {};
  for (const metric of metrics) {
    const key = metric.as ?? metric.field;
    const sum = rows.reduce((was, row) => was + Number(row[key] ?? 0), 0);
    totals[key] = Math.round(sum * 10) / 10;
  }

  /// Only a sort on a measure is honoured; the rows already come in the grouping's own order.
  const order = spec.sort?.[0];
  if (order && metrics.some((one) => (one.as ?? one.field) === order.by)) {
    const sign = order.dir === 'desc' ? -1 : 1;
    rows.sort((a, b) => sign * (Number(a[order.by] ?? 0) - Number(b[order.by] ?? 0)));
  }

  return {
    columns,
    rows,
    totals: metrics.length > 0 && rows.length > 1 ? totals : null,
    ranAt: new Date().toISOString(),
    credits: [],
  };
}

/**
 * A chart's question as the server draws it: a line or bars split by time, or not split, along the
 * page's grouping; one split by type or unit keeps its split.
 */
export function regrouped(widget: Widget, time: string | undefined): ReportSpec {
  const query = widget.query as ReportSpec;
  const first = query.groupBy?.[0];
  const chart = widget.view.kind === 'line' || widget.view.kind === 'bar';
  if (!chart || (first && first.field !== 'day')) return query;
  if (first && !time) return query;
  const granularity = time && time !== 'day' ? { granularity: time } : {};
  return {
    ...query,
    groupBy: [{ field: 'day', ...granularity }],
    sort: [{ by: 'day', dir: 'asc' }],
  };
}
