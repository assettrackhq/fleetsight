import type { Catalog, Field } from '../catalog.js';
import { DRIVER_SELECTION, type GroupLevel, type Op, type ReportSpec } from '../spec.js';
import type { Raw } from './types.js';

/** All fragments of one source row, for counts after temporal attribution. */
export const DRIVER_ORIGINAL = Symbol('driver-attributed source row');
/** Temporally apportioned additive measures, before attribution, shared by a row's fragments. */
export const DRIVER_WHOLE_MEASURES = Symbol('driver-attributed whole measures');

export type DriverSpan = {
  id: string;
  name: string;
  from: number;
  to: number;
  groupIds: string[];
};

function values(row: Raw, field: string): unknown[] {
  const value = row[field];
  return Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
}

function one(left: unknown, op: Op, right: unknown): boolean {
  if (op === 'contains')
    return String(left)
      .toLowerCase()
      .includes(String(right ?? '').toLowerCase());
  if (op === '=') return String(left) === String(right);
  if (op === '!=') return String(left) !== String(right);
  return false;
}

/** Unknown attribution never satisfies a personal predicate except an explicitly null one. */
export function driverMatches(row: Raw, field: string, op: Op, value: unknown): boolean {
  const known = values(row, field);
  if (value === null) return op === '=' ? known.length === 0 : op === '!=' && known.length > 0;
  if (known.length === 0) return false;
  if (op === 'in')
    return (
      Array.isArray(value) && known.some((left) => value.some((right) => one(left, '=', right)))
    );
  if (op === '!=') return known.every((left) => one(left, op, value));
  if (op === '=' || op === 'contains') return known.some((left) => one(left, op, value));
  return false;
}

/** A report's direct and current-group selections are a union, not two extra AND conditions. */
export function matchesDriverSelection(
  row: Raw,
  selected: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  const id = row.driverId;
  if (typeof id !== 'string') return false;
  const memberships = selected.get(id);
  if (!memberships) return false;
  return (
    memberships.has('*') ||
    values(row, 'driverGroupId').some((group) => memberships.has(String(group)))
  );
}

/** Sum a measure's evidence in one assignment, counting a shared evidence key once. */
function evidenceWithin(
  row: Raw,
  field: Field | undefined,
  start: number,
  end: number,
): number | undefined {
  const evidence = field?.instants ? row[field.instants] : undefined;
  if (!Array.isArray(evidence)) return undefined;
  let total = 0;
  const distinct = new Set<unknown>();
  for (const one of evidence as (number | { at: unknown; value?: unknown; key?: unknown })[]) {
    const record = typeof one === 'object' && one !== null ? one : undefined;
    const at = Number(record?.at ?? one);
    if (!Number.isFinite(at) || at < start || at >= end) continue;
    const key = record?.key;
    if (key !== undefined) {
      if (distinct.has(key)) continue;
      distinct.add(key);
    }
    total += Number(record?.value ?? 1);
  }
  return total;
}

/** Split intervals at assignment boundaries. Group fan-out stays in the ordinary grouping stage. */
export function splitDriverIntervals(
  rows: Raw[],
  spec: ReportSpec,
  levels: GroupLevel[],
  catalog: Catalog,
): Raw[] {
  const fields = new Map<string, Field>(
    Object.entries(catalog.sources[spec.source]?.fields ?? {}).map(([key, field]) => [
      key,
      { key, ...field },
    ]),
  );
  const evidenceFields = new Set(
    [...fields.values()].flatMap((field) => (field.instants ? [field.instants] : [])),
  );
  const stampLevels = levels.filter((level) => fields.get(level.field)?.shape === 'stamp');
  return rows.flatMap((row): Raw[] => {
    const spans = (Array.isArray(row.driverSpans) ? row.driverSpans : []) as DriverSpan[];
    const from = Number(row.begin);
    const to = Number(row.end);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return [{ ...row, driverSpans: undefined }];
    const point = from === to;
    const cuts = point
      ? [from]
      : [...new Set([from, to, ...spans.flatMap((span) => [span.from, span.to])])]
          .filter((instant) => instant >= from && instant <= to)
          .sort((a, b) => a - b);
    const segments: {
      span?: DriverSpan;
      start: number;
      end: number;
      part: number;
      whole: number;
    }[] = [];
    if (point) {
      for (const span of spans.filter(
        (one) => one.from <= from && (from < one.to || (one.from === from && one.to === from)),
      ))
        segments.push({ span, start: from, end: to, part: 1, whole: 1 });
      if (segments.length === 0) segments.push({ start: from, end: to, part: 1, whole: 1 });
    } else {
      for (let index = 0; index < cuts.length - 1; index++) {
        const start = cuts[index]!;
        const end = cuts[index + 1]!;
        if (start === end) continue;
        const active = spans.filter((span) => span.from < end && span.to > start);
        const part = end - start;
        const whole = to - from;
        if (active.length === 0) segments.push({ start, end, part, whole });
        else for (const span of active) segments.push({ span, start, end, part, whole });
      }
    }
    const wholeMeasures: Raw = {};
    for (const [key, value] of Object.entries(row)) {
      const field = fields.get(key);
      if (
        field?.kind === 'measure' &&
        field.additive !== false &&
        !field.whole &&
        key !== 'events' &&
        typeof value === 'number'
      )
        wholeMeasures[key] = value;
    }
    return segments.map(({ span, start, end, part, whole }) => {
      const out: Raw = {
        [DRIVER_ORIGINAL]: row,
        [DRIVER_WHOLE_MEASURES]: wholeMeasures,
      };
      for (const [key, value] of Object.entries(row)) {
        if (
          evidenceFields.has(key) ||
          key === 'driverSpans' ||
          key.startsWith('driver') ||
          key === 'driverGroupNames'
        )
          continue;
        const field = fields.get(key);
        const additive = field?.kind === 'measure' && field.additive !== false;
        const timed = point ? undefined : evidenceWithin(row, field, start, end);
        if (timed !== undefined) {
          out[key] = timed;
        } else if (!point && field?.whole && typeof value === 'number') {
          // A range count, such as a visit, belongs to the assignment under which the range began.
          out[key] = start === from ? value : 0;
        } else {
          out[key] =
            !point && additive && typeof value === 'number' && whole > 0
              ? value * (part / whole)
              : value;
        }
      }
      if (span) {
        out.driverId = span.id;
        out.driverName = span.name;
        out.driverGroupId = span.groupIds;
        const names = row.driverGroupNames as Record<string, string> | undefined;
        out.driverGroup = span.groupIds.map((id) => String(names?.[id] ?? id));
      } else {
        out.driverId = undefined;
        out.driverName = undefined;
        out.driverGroupId = [];
        out.driverGroup = [];
      }
      /// Group every requested stamp. Only an occurrence's own start/end is clipped: unrelated
      /// public stamps and null/missing values stay untouched, including a health lastSeen point.
      for (const level of stampLevels) {
        if (out[level.field] === undefined || out[level.field] === null) continue;
        const value = Number(out[level.field]);
        if (['began', 'entered'].includes(level.field)) out[level.field] = Math.max(start, value);
        else if (['ended', 'left'].includes(level.field)) out[level.field] = Math.min(end, value);
      }
      if (spec[DRIVER_SELECTION]) {
        // The symbol itself never serializes: this only narrows the interval allocation above.
        out[DRIVER_SELECTION] = spec[DRIVER_SELECTION];
      }
      return out;
    });
  });
}
