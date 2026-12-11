// Every number an install might want different, with its own name and the reason it exists.
// Arithmetic (milliseconds in a minute) and wire constants (the session cookie's name) are not
// limits and stay where they are used.

/**
 * Expo inlines `process.env.EXPO_PUBLIC_*` at build time, and only where the property is written
 * out literally: a lookup by a computed name reads nothing. Each limit therefore names its own
 * variable here, which is also why this table is the only place that reads the environment.
 */
const num = (raw: string | undefined, fallback: number): number => {
  const read = Number(raw);
  return Number.isFinite(read) && read > 0 ? read : fallback;
};

export const LIMITS = {
  /** How often the fleet and the event board ask again. A fleet of a few hundred units on a
   *  mobile connection is the case this is tuned for; an install watching more can raise it. */
  pollMs: num(process.env.EXPO_PUBLIC_FS_POLL_MS, 15_000),

  /** A call that has not answered by now has failed as far as a person walking is concerned. */
  timeoutMs: num(process.env.EXPO_PUBLIC_FS_TIMEOUT_MS, 20_000),

  /** Cards and clips per page. One screenful and a little, so the first page draws fast. */
  pageSize: num(process.env.EXPO_PUBLIC_FS_PAGE_SIZE, 25),

  /** How far back the day picker on the track screen offers to go. */
  historyDays: num(process.env.EXPO_PUBLIC_FS_HISTORY_DAYS, 14),

  /** The fit-the-fleet zoom cap: past this, one yard of parked vans fills the screen. */
  fitMaxZoom: num(process.env.EXPO_PUBLIC_FS_FIT_MAX_ZOOM, 13),

  /** A span narrower than this is one place, not a spread: it is centred instead of fitted. */
  fitMinSpanDeg: num(process.env.EXPO_PUBLIC_FS_FIT_MIN_SPAN_DEG, 0.01),
} as const;
