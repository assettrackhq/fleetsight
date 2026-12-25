import { instantsOf, shiftDay, wallAt } from '@routly/contract/plain';
import { DAY_MS } from '../../config/time.js';

export type Clock = { wallTime: string; days: number[]; zone: string };
export type Slot = { wall: string; instants: number[] };

function forDay(day: string, clock: Clock): Slot | null {
  const weekday = new Date(`${day}T00:00:00.000Z`).getUTCDay() || 7;
  if (!clock.days.includes(weekday)) return null;
  const wall = Date.parse(`${day}T${clock.wallTime}:00.000Z`);
  return { wall: `${day}T${clock.wallTime}`, instants: instantsOf(wall, clock.zone) };
}
/** The next wall is still future even when advancing clocks skipped it; it is not a real UTC instant. */
export function nextSlot(clock: Clock, from: number, until = from + 9 * DAY_MS): Slot | null {
  const entry = wallAt(from, clock.zone);
  const local = new Date(entry).toISOString().slice(0, 16);
  const days = Math.ceil((until - from) / DAY_MS) + 1;
  for (let n = 0; n <= days; n++) {
    const slot = forDay(shiftDay(new Date(entry).toISOString().slice(0, 10), n), clock);
    if (!slot) continue;
    if (slot.wall <= local) continue;
    if (slot.instants[0] !== undefined && slot.instants[0] <= from) continue;
    return slot;
  }
  return null;
}
/** Rebuild every wall after an immutable stored local-wall cursor, never by converting it to UTC. */
export const wallLabel = (wall: string): string => wall.replace('T', ' ');
export function slotsBetween(clock: Clock, afterWall: string, until: number): Slot[] {
  const end = wallAt(until, clock.zone);
  const days = Math.ceil((until - Date.parse(afterWall)) / DAY_MS) + 2;
  const out: Slot[] = [];
  for (let n = 0; n <= days; n++) {
    const slot = forDay(shiftDay(afterWall.slice(0, 10), n), clock);
    if (
      slot &&
      slot.wall > afterWall &&
      new Date(slot.wall).toISOString() <= new Date(end).toISOString()
    )
      out.push(slot);
  }
  return out;
}
