// The demo fleet on the move. Each unit that is online drives a round of streets of its own (see
// roads.ts): a drive, a short stop inside the trip, a drive on, then parked. All of it is read off
// the clock, so whichever screen asks at a moment hears the same fleet. The unit that has gone
// quiet stays quiet: the demo keeps one offline on purpose.
import type { Unit } from '@/api';
import { tripsFor } from './query';
import { roundOf, spotOn } from './roads';

const PHASES: { status: Unit['status']; s: number }[] = [
  { status: 'moving', s: 70 },
  { status: 'idle', s: 15 },
  { status: 'moving', s: 40 },
  { status: 'stopped', s: 25 },
];
const CYCLE_S = PHASES.reduce((sum, p) => sum + p.s, 0);
const DRIVE_S = PHASES.reduce((sum, p) => sum + (p.status === 'moving' ? p.s : 0), 0);
type Home = { kmh: number; lag: number };
const homes = new Map<string, Home>();

/** Where the loop stands at `now`: the phase, how long it has lasted, and seconds driven so far. */
export function phaseAt(seconds: number) {
  const laps = Math.floor(seconds / CYCLE_S);
  let t = seconds - laps * CYCLE_S;
  let driven = laps * DRIVE_S;
  for (const p of PHASES) {
    if (t < p.s)
      return { status: p.status, for: t, driven: driven + (p.status === 'moving' ? t : 0) };
    if (p.status === 'moving') driven += p.s;
    t -= p.s;
  }
  return { status: PHASES[0]!.status, for: 0, driven };
}

/** Moves every online unit to where its loop has it at `now`, in place, as the router reads them. */
export function advance(fleet: Unit[], now: number): void {
  fleet.forEach((u, i) => {
    if (u.status === 'offline' && !homes.has(u.id)) return;
    const home = homes.get(u.id) ?? {
      kmh: u.position.speed || 30 + i * 6,
      lag: now / 1000 - i * 37,
    };
    homes.set(u.id, home);
    const at = phaseAt(now / 1000 - home.lag);
    const round = roundOf(u.id);
    if (round) {
      const spot = spotOn(round, at.driven * (home.kmh / 3.6));
      [u.position.latitude, u.position.longitude] = spot.at;
      u.position.direction = spot.heading;
    }
    u.status = at.status;
    u.acc = at.status !== 'stopped';
    u.position.speed =
      at.status === 'moving' ? Math.round(home.kmh * (0.85 + 0.15 * Math.sin(now / 7000 + i))) : 0;
    u.stateMs = Math.round(at.for * 1000);
    u.lastSeenAt = new Date(now).toISOString();
    if (u.connected) u.lastActiveAt = u.lastSeenAt;
    // Today's distance is today's trips, as the server sums it, so the card and its trips agree.
    u.distanceTodayKm = tripsFor(u, new Date(now).toISOString().slice(0, 10)).reduce(
      (km, t) => km + t.distanceKm,
      0,
    );
  });
}
