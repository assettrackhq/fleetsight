// Where the measured ingest sits on the clock, shared by the history seed and the batch replay:
// the history ends before the replay begins and the replay ends before now, so every fix arrives
// in order and none is dated in the future.
import { DAY_MS } from '../../src/config/time.js';
import type { LoadOptions } from './options.js';

export interface Plan {
  units: number;
  days: number;
  rounds: number;
  at: number;
  ingestStart: number;
  firstDay: string;
  lastDay: string;
}

const dateOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export function planOf(options: LoadOptions, now: number): Plan {
  const rounds = Math.ceil((options.batches * options.perBatch) / options.units);
  const windowMs = rounds * options.everyS * 1000;
  const ingestStart = now - windowMs - 60_000;
  /// The history fills whole UTC days behind the replay, so no day hangs into the measured window.
  const lastMidnight = Math.floor(ingestStart / DAY_MS) * DAY_MS - DAY_MS;
  const firstMidnight = lastMidnight - (options.days - 1) * DAY_MS;
  return {
    units: options.units,
    days: options.days,
    rounds,
    at: now,
    ingestStart,
    firstDay: dateOf(firstMidnight),
    lastDay: dateOf(lastMidnight),
  };
}

export const lastMidnightOf = (plan: Plan): number => Date.parse(`${plan.lastDay}T00:00:00.000Z`);
