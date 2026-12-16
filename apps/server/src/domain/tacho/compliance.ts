// A driver's infringements, read from every card file of theirs that touches a period. Files are
// merged by day before the rules run, because a weekly limit spans the downloads that split it.
import type { TachoCompliance, TachoInfringement } from '@fleetsight-core/contract';
import { type ActivityDay, analyzeDrivingTimes } from 'dddparser';
import { and, eq, gte, lte } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { tachoFile } from '../../db/schema.js';
import { media } from '../../ports/index.js';
import { dayOf, dayStart, shiftDay } from '../../reports/day.js';
import { driverExists } from '../drivers/index.js';
import { installZone } from '../settings/index.js';
import { uncovered } from './export.js';
import { cardActivity } from './read.js';

/// The days before `from` read as context. The two-week driving limit looks back one fixed week
/// and the weekly rest six 24-hour periods, so four weeks hold every rule's look-back.
const CONTEXT_DAYS = 28;

type File = { storageKey: string; downloadedAt: Date | null; receivedAt: Date };

/** One day per date across files; a date two files hold is taken from the newer download. */
export function mergeDays(files: { at: number; days: ActivityDay[] }[]): ActivityDay[] {
  const byDate = new Map<string, { at: number; day: ActivityDay }>();
  for (const file of files)
    for (const day of file.days) {
      const held = byDate.get(day.date);
      if (!held || file.at > held.at) byDate.set(day.date, { at: file.at, day });
    }
  return [...byDate.values()].map((v) => v.day).sort((a, b) => a.date.localeCompare(b.date));
}

export async function driverCompliance(
  driverId: string,
  query: { from?: string; to?: string },
): Promise<TachoCompliance | { error: string } | undefined> {
  const from = dayOf(query.from)?.day;
  const to = dayOf(query.to)?.day;
  if (!from || !to) return { error: 'from and to are days, YYYY-MM-DD' };
  if (to < from) return { error: 'to is on or after from' };
  const span = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  if (span > limits.tacho.complianceDays)
    return { error: `a period is at most ${limits.tacho.complianceDays} days` };
  if (!(await driverExists(driverId))) return undefined;

  const since = shiftDay(from, -CONTEXT_DAYS);
  const rows: File[] = await db
    .select({
      storageKey: tachoFile.storageKey,
      downloadedAt: tachoFile.downloadedAt,
      receivedAt: tachoFile.receivedAt,
    })
    .from(tachoFile)
    .where(
      and(
        eq(tachoFile.driverId, driverId),
        eq(tachoFile.kind, 'card'),
        lte(tachoFile.firstDay, to),
        gte(tachoFile.lastDay, since),
      ),
    );
  const read: { at: number; days: ActivityDay[] }[] = [];
  for (const row of rows) {
    const bytes = await media().read(row.storageKey);
    if (!bytes) continue;
    const days = cardActivity(new Uint8Array(bytes)).filter((d) => d.date >= since && d.date <= to);
    read.push({ at: (row.downloadedAt ?? row.receivedAt).getTime(), days });
  }
  const days = mergeDays(read);

  const timeZone = await installZone();
  const report = analyzeDrivingTimes(days, { timeZone });
  const start = dayStart(from, timeZone);
  const end = dayStart(shiftDay(to, 1), timeZone);
  const inPeriod = (i: { start: string; end: string }) =>
    Date.parse(i.end) > start && Date.parse(i.start) < end;
  return {
    driverId,
    from,
    to,
    timeZone,
    files: read.length,
    infringements: report.infringements.filter(inPeriod).map(
      (i): TachoInfringement => ({
        rule: i.rule as TachoInfringement['rule'],
        severity: i.severity,
        start: i.start,
        end: i.end,
        measuredMinutes: Math.round(i.measuredMinutes),
        limitMinutes: Math.round(i.limitMinutes),
        message: i.message,
      }),
    ),
    days: report.days
      .filter((d) => d.date >= from && d.date <= to)
      .map(({ date, driving, work, availability, rest, unknown }) => ({
        date,
        driving,
        work,
        availability,
        rest,
        unknown,
      })),
    // note: card days are UTC dates, so a gap edge may sit a day off the install's zone; the
    // parser would need to split days by zone to say it exactly.
    gaps: uncovered(
      from,
      to,
      days.map((d) => ({ firstDay: d.date, lastDay: d.date })),
    ).map(([a, b]) => ({ from: a, to: b })),
  };
}
