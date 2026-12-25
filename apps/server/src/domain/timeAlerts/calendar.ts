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
/** A recurring ambiguous wall selects its first instant, with the same local wall never repeated. */
export function nextSlot(clock: Clock, from: number, until = from + 9 * DAY_MS): Slot | null {
  const entry = wallAt(from, clock.zone);
  const local = new Date(entry).toISOString().slice(0, 16);
  const days = Math.ceil((until - from) / DAY_MS) + 1;
  for (let n = 0; n <= days; n++) {
    const slot = forDay(shiftDay(new Date(entry).toISOString().slice(0, 10), n), clock);
    if (!slot) continue;
    if (slot.wall <= local) continue;
    if (slot.instants[0] !== undefined && slot.instants[0] <= from) continue;
    // Precomputed ZoneInfo maps both repeated instants to the first one in sidecar clocks.
    if (slot.instants.length > 1 && slot.instants[0] === slot.instants[1]) {
      return { ...slot, instants: [] };
    }
    return slot;
  }
  return null;
}
export const wallLabel = (wall: string): string => wall.replace('T', ' ');

/** Reconstruct from the real boundary instant, recording gaps only once their wall has passed. */
export function slotsBetween(clock: Clock, after: string, until: number): Slot[] {
  const afterAt = new Date(after).getTime();
  const local = new Date(wallAt(until, clock.zone)).toISOString().slice(0, 16);
  const days = Math.ceil((until - afterAt) / DAY_MS) + 3;
  const out: Slot[] = [];
  const anchor = new Date(wallAt(afterAt, clock.zone));
  const start = anchor.toISOString().slice(0, 10);
  for (let n = 0; n <= days; n++) {
    const day = shiftDay(start, n);
    const slot = forDay(day, clock);
    if (!slot) continue;
    const first = slot.instants[0];
    if (first !== undefined && first > afterAt && first <= until) out.push(slot);
    // There is no invented UTC fallback for a nonexistent wall; the null remains in history.
    if (first === undefined && slot.wall <= local) out.push(slot);
  }
  return out;
}
