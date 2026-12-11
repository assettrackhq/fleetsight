// What the lane chart reads out of an answer: the spans per unit and the stretch of time to draw.
import type { ReportResult } from '@/api';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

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

/**
 * The stretch the lanes cover. Within one day it is the hours the fleet was active, widened to
 * even hours and to now, so a quiet night does not take half the width; past a day it runs
 * midnight to midnight with a mark per day.
 */
export function windowOf(lanes: Lane[], now: number) {
  const spans = lanes.flatMap((one) => one.spans);
  const first = Math.min(...spans.map((one) => one.from));
  const last = Math.max(...spans.map((one) => one.to));
  const midnight = new Date(first).setHours(0, 0, 0, 0);
  if (last - midnight > DAY_MS) {
    const end = new Date(last).setHours(24, 0, 0, 0);
    const marks = Array.from(
      { length: Math.round((end - midnight) / DAY_MS) },
      (_, i) => midnight + i * DAY_MS,
    );
    return { start: midnight, end, marks, daily: true };
  }
  const sameDay = now > midnight && now < midnight + DAY_MS;
  const evenFloor = (ms: number) =>
    midnight + Math.floor((ms - midnight) / (2 * HOUR_MS)) * 2 * HOUR_MS;
  const start = evenFloor(first);
  // Today runs to midnight so the rest of the day shows as not yet happened.
  const end = sameDay
    ? midnight + DAY_MS
    : Math.min(evenFloor(last - 1) + 2 * HOUR_MS, midnight + DAY_MS);
  const marks = Array.from(
    { length: Math.round((end - start) / (2 * HOUR_MS)) },
    (_, i) => start + i * 2 * HOUR_MS,
  );
  return { start, end, marks, daily: false };
}
