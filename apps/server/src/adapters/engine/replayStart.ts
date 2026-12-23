// Where a recompute starts: the earliest moment the engine still holds something open for the unit
// and the kept fixes it reaches back over, so one chunk equals a recompute over the whole history.
import { limits } from '../../config/limits.js';
import { SECOND_MS } from '../../config/time.js';
import type { RunSettings } from '../../domain/settings/index.js';
import { engineContextIn } from './context.js';
import { reachBack } from './feed.js';
import { storedFixes } from './jobContext.js';
import { gapMs, stillMs, type TripSettings } from './tripSettings.js';

/// The longest any calculator of the unit keeps an episode alive across a break, in ms: the trip's
/// still time or an alert's ignore-under window, the latter read off the unit's resolved profile.
async function horizonMs(
  vehicleId: string,
  settings: TripSettings,
  run?: RunSettings,
): Promise<number> {
  const profile = (await engineContextIn(run).profiles('calculators', [vehicleId])).get(vehicleId);
  if (!profile) return stillMs(settings);
  let most = 0;
  for (const calculator of Object.values(profile.config))
    most = Math.max(most, calculator.behavior?.maxInactiveS ?? 0);
  return most * SECOND_MS;
}

/// The earliest fix of the kept chain reaching `at`: walks back page by page while each gap to the
/// next fix is shorter than a silence or within the horizon, stopping at a gap boundary or `floor`.
async function chainStart(
  ident: string,
  at: Date,
  floor: Date,
  gap: number,
  horizon: number,
): Promise<Date> {
  let start = at;
  let newer = at.getTime();
  let cursor = at;
  for (;;) {
    const page = await storedFixes.before(ident, cursor, limits.units.replayChunk);
    if (page.length === 0) return start;
    for (const row of page) {
      const when = Date.parse(row.timestamp);
      const spacing = newer - when;
      if (spacing >= gap && spacing > horizon) return start;
      if (when <= floor.getTime()) return floor;
      start = new Date(when);
      newer = when;
    }
    if (page.length < limits.units.replayChunk) return start;
    cursor = new Date(Date.parse(page.at(-1)?.timestamp ?? ''));
  }
}

/// Where a recompute starts to equal one over the whole history: the kept-fix chain and what the
/// engine still holds or closed within its horizon, iterated until neither reaches earlier.
export async function replayStartOf(
  vehicleId: string,
  ident: string,
  from: Date,
  floor: Date,
  settings: TripSettings,
  run?: RunSettings,
): Promise<Date> {
  const horizon = await horizonMs(vehicleId, settings, run);
  const gap = gapMs(settings);
  let start = from;
  for (;;) {
    const back = await reachBack(vehicleId, start, horizon);
    const chained = await chainStart(ident, back, floor, gap, horizon);
    const next = new Date(Math.max(Math.min(back.getTime(), chained.getTime()), floor.getTime()));
    if (next.getTime() >= start.getTime()) return start;
    start = next;
  }
}
