// What the lane chart reads out of an answer: the spans per unit and the stretch of time to draw.
import { dayIn, daySpan, instantOf, wallAt } from '@routly/contract/plain';
import type { ReportResult } from '@/api';
import { DAY_MS, HOUR_MS, stampMs } from '@/domain/time';
import { timeZone } from '@/format';

const stampAt = (cell: unknown) => stampMs(cell) ?? Number.NaN;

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

const TWO_HOURS = 2 * HOUR_MS;

/// The day of the reader's that `ms` falls in, from its midnight to the next.
const dayAround = (ms: number) => daySpan(dayIn(ms, timeZone()), timeZone());

/// The even hour of the reader's clock at or before `ms`.
const evenFloor = (ms: number) => {
  const wall = wallAt(ms, timeZone());
  return instantOf(wall - (wall % TWO_HOURS), timeZone());
};

/// The even hour of the reader's clock at or after `ms`. In the second pass of an hour shown twice the
/// clock's own answer is the first pass, already behind, so the hour is counted on from `ms`.
const evenCeil = (ms: number) => {
  const wall = wallAt(ms, timeZone());
  const past = wall % TWO_HOURS;
  if (past === 0) return ms;
  const next = instantOf(wall - past + TWO_HOURS, timeZone());
  return next > ms ? next : ms + TWO_HOURS - past;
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
  const { start: midnight, end: tomorrow } = dayAround(first);
  if (last > tomorrow) {
    const { end } = dayAround(last);
    const marks: number[] = [];
    for (let day = midnight; day < end; day = dayAround(day).end) marks.push(day);
    return { start: midnight, end, marks, daily: true };
  }
  const sameDay = now >= midnight && now < tomorrow;
  const start = evenFloor(first);
  let end = sameDay ? tomorrow : Math.min(evenCeil(last), tomorrow);
  if (end <= start) end = Math.min(evenCeil(start + 1), tomorrow);
  const wall = wallAt(midnight, timeZone());
  const dawn = wall - (wall % DAY_MS);
  const marks: number[] = [];
  for (let hour = 0; hour < 24; hour += 2) {
    const at = instantOf(dawn + hour * HOUR_MS, timeZone());
    if (at >= start && at < end) marks.push(at);
  }
  return { start, end, marks, daily: false };
}
