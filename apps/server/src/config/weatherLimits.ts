// The weather kept on events. Part of the `limits` table, kept apart only for its length.

import { num, within } from './env.js';
import { HOUR_MS, MINUTE_MS, SECOND_MS } from './time.js';

const count = (name: string, fallback: number, max: number) =>
  within(name, fallback, { min: 1, max, whole: true });

/// The source gives itself away for free on terms about traffic, so the bounds of these keep an
/// install inside them whatever is typed: https://api.met.no/doc/TermsOfService
export const weatherLimits = {
  weather: {
    /// How often the events without weather are looked at.
    every: within('FS_WEATHER_EVERY_SECONDS', 60, { min: 10, max: 600, whole: true }) * SECOND_MS,
    /// An event older than this keeps no weather: the source documents no past hours, so an hour is
    /// also the most this may be. A product threshold.
    cutoff: within('FS_WEATHER_CUTOFF_MINUTES', 60, { min: 1, max: 60, whole: true }) * MINUTE_MS,
    /// The pause between two requests, for the whole install. The source allows 20 requests a second
    /// to all installs together: at the default one install makes at most one in two seconds.
    gap: within('FS_WEATHER_GAP_MS', 2000, { min: 1000, max: 60_000, whole: true }),
    /// Requests for one organisation in one run, so a burst in one does not hold up the others.
    perRun: count('FS_WEATHER_PER_RUN', 30, 1000),
    /// Events one run reads, oldest first. The rest waits in the database for the next run.
    queue: count('FS_WEATHER_QUEUE', 500, 10_000),
    /// How long a reply is used before it may be asked for again, when the source names no later
    /// time. The source wants three hours outside the Nordics, so no install may ask sooner.
    keep: within('FS_WEATHER_KEEP_MINUTES', 180, { min: 180, max: 1440, whole: true }) * MINUTE_MS,
    /// The longest a reply is used, and the age past which it is asked for whole: protects events
    /// from a wrong `Expires`.
    keepMost: 24 * HOUR_MS,
    /// The part of a reply that is kept. It covers a reply renewed at the very end of `keepMost`.
    steps: 48 * HOUR_MS,
    /// Squares of about a kilometre held in memory, some kilobytes each.
    squares: count('FS_WEATHER_SQUARES', 2000, 100_000),
    deadline:
      within('FS_WEATHER_DEADLINE_SECONDS', 10, { min: 1, max: 60, whole: true }) * SECOND_MS,
    /// How long the source is left alone after a "too many requests" and after a failure of its
    /// own; both double with each failure in a row, up to `pauseMost`, which a refusal takes at once.
    pauseBusy: count('FS_WEATHER_PAUSE_BUSY_MINUTES', 15, 360) * MINUTE_MS,
    pauseFailed: count('FS_WEATHER_PAUSE_FAILED_MINUTES', 5, 360) * MINUTE_MS,
    pauseMost: 6 * HOUR_MS,
    /// When an event carries the ice-risk flag: a temperature from one to the other, both included,
    /// with at least this much precipitation in the hour. A judgement and not a standard: it leaves
    /// room for a road colder than the air and a forecast a degree off. Product thresholds.
    iceMinC: num('FS_ICE_MIN_C', -3),
    iceMaxC: num('FS_ICE_MAX_C', 1),
    iceLeastMm: num('FS_ICE_PRECIPITATION_MM', 0.1),
  },
};
