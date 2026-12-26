// The recurring schedule boundary in the organisation's explicit IANA zone. The actual instant is
// decided by the shared zone helpers; a repeated wall chooses its first instant and a skipped wall
// is kept as a gap with no UTC fallback.
import type { ReportScheduleCadence, ReportScheduleDst } from '@routly/contract';
import { dayStart, instantsOf, shiftDay, wallAt } from '@routly/contract/plain';
import { nextSlot, type Slot } from '../timeAlerts/index.js';

export type ScheduleClock = {
  cadence: ReportScheduleCadence;
  atTime: string;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  zone: string;
};

export type NextBoundary = {
  wall: string;
  at: Date | null;
  dst: ReportScheduleDst;
};

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];

function dstOf(instants: number[]): ReportScheduleDst {
  return instants.length === 0 ? 'gap' : instants.length > 1 ? 'repeated' : 'normal';
}

function fromSlot(slot: Slot): NextBoundary {
  return {
    wall: slot.wall,
    at: slot.instants[0] === undefined ? null : new Date(slot.instants[0]),
    dst: dstOf(slot.instants),
  };
}

const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

const pad = (value: number): string => String(value).padStart(2, '0');

/** A day of month past the month end is clamped to its last day, never rolled into the next month. */
function nextMonthly(clock: ScheduleClock, fromMs: number, localWall: string, localDay: string) {
  const [startYear, startMonth] = localDay.split('-').map(Number);
  let year = startYear!;
  let month = startMonth!;
  for (let step = 0; step < 24; step++) {
    const day = String(Math.min(clock.dayOfMonth ?? 1, daysInMonth(year, month))).padStart(2, '0');
    const wall = `${year}-${String(month).padStart(2, '0')}-${day}T${clock.atTime}`;
    if (wall > localWall) {
      const instants = instantsOf(Date.parse(`${wall}:00.000Z`), clock.zone);
      if (instants[0] === undefined || instants[0] > fromMs) {
        return {
          wall,
          at: instants[0] === undefined ? null : new Date(instants[0]),
          dst: dstOf(instants),
        };
      }
    }
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return null;
}

export function nextBoundary(clock: ScheduleClock, fromMs: number): NextBoundary | null {
  const localWall = new Date(wallAt(fromMs, clock.zone)).toISOString().slice(0, 16);
  if (clock.cadence === 'monthly') {
    return nextMonthly(clock, fromMs, localWall, localWall.slice(0, 10));
  }
  const days = clock.cadence === 'daily' ? ALL_DAYS : [clock.dayOfWeek ?? 1];
  const slot = nextSlot({ wallTime: clock.atTime, days, zone: clock.zone }, fromMs);
  return slot ? fromSlot(slot) : null;
}

export type ScheduleOccurrence = {
  boundaryKey: string;
  wall: string;
  scheduledAt: Date | null;
  dst: ReportScheduleDst;
  fromDay: string;
  toDay: string;
  from: Date;
  to: Date;
};

/** The report period and durable boundary key for one schedule wall. */
export function occurrenceOf(clock: ScheduleClock, boundary: NextBoundary): ScheduleOccurrence {
  const day = boundary.wall.slice(0, 10);
  let fromDay: string;
  let toDay: string;
  if (clock.cadence === 'daily') {
    fromDay = shiftDay(day, -1);
    toDay = fromDay;
  } else if (clock.cadence === 'weekly') {
    fromDay = shiftDay(day, -7);
    toDay = shiftDay(day, -1);
  } else {
    const [year, month] = day.split('-').map(Number) as [number, number];
    const previousYear = month === 1 ? year - 1 : year;
    const previousMonth = month === 1 ? 12 : month - 1;
    fromDay = `${previousYear}-${pad(previousMonth)}-01`;
    toDay = `${previousYear}-${pad(previousMonth)}-${pad(daysInMonth(previousYear, previousMonth))}`;
  }
  return {
    boundaryKey: `${boundary.wall}|${clock.zone}|${boundary.dst}`,
    wall: boundary.wall,
    scheduledAt: boundary.at,
    dst: boundary.dst,
    fromDay,
    toDay,
    from: new Date(dayStart(fromDay, clock.zone)),
    to: new Date(dayStart(shiftDay(toDay, 1), clock.zone)),
  };
}
