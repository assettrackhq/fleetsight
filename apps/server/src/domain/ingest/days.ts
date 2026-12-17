// How much one unit did on each day of a stretch: the numbers under the day strip, so someone
// sees which days hold anything before opening one.
import { and, count, eq, gte, lt } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { event, interval, media, telemetry } from '../../db/schema.js';
import { daySpan, shiftDay } from '../../reports/day.js';
import { installZone } from '../settings/index.js';
import { identOf } from './sensors.js';

export type DayCount = {
  day: string;
  messages: number;
  trips: number;
  events: number;
  media: number;
};

/** Each day from `from` to `to`, both "YYYY-MM-DD" in the install's zone; `null` when no such unit. */
export async function dayCounts(id: string, from: string, to: string): Promise<DayCount[] | null> {
  const ident = await identOf(id);
  if (!ident) return null;
  const zone = await installZone();
  const out: DayCount[] = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    const span = daySpan(day, zone);
    const start = new Date(span.start);
    const end = new Date(span.end);
    const n = (q: { n: number } | undefined) => q?.n ?? 0;
    out.push({
      day,
      messages: n(
        (
          await db
            .select({ n: count() })
            .from(telemetry)
            .where(and(eq(telemetry.ident, ident), gte(telemetry.at, start), lt(telemetry.at, end)))
        )[0],
      ),
      trips: n(
        (
          await db
            .select({ n: count() })
            .from(interval)
            .where(
              and(
                eq(interval.vehicleId, id),
                eq(interval.type, 'trip'),
                gte(interval.begin, start),
                lt(interval.begin, end),
              ),
            )
        )[0],
      ),
      events: n(
        (
          await db
            .select({ n: count() })
            .from(event)
            .where(
              and(
                eq(event.vehicleId, id),
                eq(event.onBoard, true),
                gte(event.occurredAt, start),
                lt(event.occurredAt, end),
              ),
            )
        )[0],
      ),
      media: n(
        (
          await db
            .select({ n: count() })
            .from(media)
            .where(
              and(eq(media.vehicleId, id), gte(media.startedAt, start), lt(media.startedAt, end)),
            )
        )[0],
      ),
    });
  }
  return out;
}
