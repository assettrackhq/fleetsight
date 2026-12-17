// What the lane chart reads out of an answer: the spans per unit and the stretch of time to draw.
import type { ReportResult } from '@/api';

/// The engine writes a stamp as UTC, "2026-03-01 09:00"; the lanes draw it on the reader's clock.
const stampAt = (cell: unknown) => Date.parse(`${String(cell ?? '').replace(' ', 'T')}:00Z`);

export type Span = { from: number; to: number; kind: string };

export interface Lane {
  unit: string;
  spans: Span[];
  /** Minutes driven, as milliseconds. */
  driving: number;
  /** The stretches between `start` and `until` it was neither driving nor standing with the engine on. */
  parked: (start: number, until: number) => [number, number][];
}

/** The intervals of an ungrouped answer, one lane per unit in name order, or null when there are none. */
export function lanesOf(result: ReportResult): Lane[] | null {
  const by = new Map<string, Span[]>();
  for (const row of result.rows) {
    const from = stampAt(row.began);
    const to = stampAt(row.ended);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) continue;
    const unit = String(row.unit ?? row.unitId ?? '—');
    by.set(unit, [...(by.get(unit) ?? []), { from, to, kind: String(row.kind ?? 'trip') }]);
  }
  if (by.size === 0) return null;
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([unit, list]) => {
      const spans = list.sort((a, b) => a.from - b.from);
      return {
        unit,
        spans,
        driving: spans
          .filter((one) => one.kind !== 'idle')
          .reduce((s, one) => s + one.to - one.from, 0),
        parked: (start, until) => {
          const out: [number, number][] = [];
          let cursor = start;
          for (const span of spans) {
            if (span.from > cursor) out.push([cursor, Math.min(span.from, until)]);
            cursor = Math.max(cursor, span.to);
            if (cursor >= until) break;
          }
          if (cursor < until) out.push([cursor, until]);
          return out.filter(([from, to]) => to > from);
        },
      };
    });
}

/// Local midnight at the start of the day `ms` falls in.
const dayStart = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

/// Local midnight of the day after the one `ms` falls in.
const nextDay = (ms: number) => {
  const d = new Date(dayStart(ms));
  d.setDate(d.getDate() + 1);
  return d.getTime();
};

/// The even local hour at or before `ms`.
const evenFloor = (ms: number) => {
  const d = new Date(ms);
  d.setHours(d.getHours() - (d.getHours() % 2), 0, 0, 0);
  return d.getTime();
};

/// The even local hour at or after `ms`.
const evenCeil = (ms: number) => {
  const d = new Date(ms);
  const even = d.getHours() - (d.getHours() % 2);
  const start = new Date(d);
  start.setHours(even, 0, 0, 0);
  if (start.getTime() === ms) return ms;
  start.setHours(even + 2, 0, 0, 0);
  return start.getTime();
};

/**
 * The stretch the lanes cover. Within one day it is the hours the fleet was active, widened to
 * even hours and to now, so a quiet night does not take half the width; past a day it runs
 * midnight to midnight with a mark per day.
 */
export function windowOf(lanes: Lane[], now: number) {
  const spans = lanes.flatMap((one) => one.spans);
  const first = Math.min(...spans.map((one) => one.from));
  const last = Math.max(...spans.map((one) => one.to));
  const midnight = dayStart(first);
  const tomorrow = nextDay(midnight);
  if (last > tomorrow) {
    const end = nextDay(last);
    const marks: number[] = [];
    for (let day = midnight; day < end; day = nextDay(day)) marks.push(day);
    return { start: midnight, end, marks, daily: true };
  }
  const sameDay = now >= midnight && now < tomorrow;
  const start = evenFloor(first);
  let end = sameDay ? tomorrow : Math.min(evenCeil(last), tomorrow);
  if (end <= start) end = Math.min(evenCeil(start + 1), tomorrow);
  const day = new Date(start);
  const marks: number[] = [];
  for (let hour = 0; hour < 24; hour += 2) {
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, 0, 0, 0).getTime();
    if (at >= start && at < end) marks.push(at);
  }
  return { start, end, marks, daily: false };
}
