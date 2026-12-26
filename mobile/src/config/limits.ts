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

  /** How often an open visit's elapsed time redraws while the zone screen is watched; the answer
   *  itself stays on the install's poll, so this only moves the displayed duration. */
  openVisitTickMs: num(process.env.EXPO_PUBLIC_FS_OPEN_VISIT_TICK_MS, 1_000),

  /** A call that has not answered by now has failed as far as a person walking is concerned. */
  timeoutMs: num(process.env.EXPO_PUBLIC_FS_TIMEOUT_MS, 20_000),

  /** Total attempts for an idempotent JSON read. Writes are never repeated by the transport. */
  readAttempts: num(process.env.EXPO_PUBLIC_FS_READ_ATTEMPTS, 3),

  /** The pause before a read is tried again when the install gave no Retry-After. */
  retryPauseMs: num(process.env.EXPO_PUBLIC_FS_RETRY_PAUSE_MS, 250),

  /** Longest Retry-After pause between read attempts. Five seconds keeps both pauses of a
   *  three-attempt read inside the default polling interval, so a refusal can reach the screen
   *  before the next poll; ordinary server-directed pauses stay unchanged. */
  retryAfterMaxMs: num(process.env.EXPO_PUBLIC_FS_RETRY_AFTER_MAX_MS, 5_000),

  /** A search waits for a pause in typing before it asks the install, so a name is one request
   *  and not one per letter. */
  searchPauseMs: num(process.env.EXPO_PUBLIC_FS_SEARCH_PAUSE_MS, 300),

  /** Search asks for its own smaller page so five independently loading groups do not turn one
   *  keystroke into five full boards. It is a product threshold, not a silent truncation. */
  searchPageSize: num(process.env.EXPO_PUBLIC_FS_SEARCH_PAGE_SIZE, 10),

  /** Vehicles and Saved Reports have no contract search query: they are fully read then filtered
   *  on the phone. The screen names this explicit cap, so no unseen match is claimed absent. */
  localSearchMatches: num(process.env.EXPO_PUBLIC_FS_LOCAL_SEARCH_MATCHES, 50),

  /** Cards and clips per page. One screenful and a little, so the first page draws fast. */
  pageSize: num(process.env.EXPO_PUBLIC_FS_PAGE_SIZE, 25),

  /** How far back the day picker on the track screen offers to go. */
  historyDays: num(process.env.EXPO_PUBLIC_FS_HISTORY_DAYS, 14),

  /** The fit-the-fleet zoom cap: past this, one yard of parked vans fills the screen. */
  fitMaxZoom: num(process.env.EXPO_PUBLIC_FS_FIT_MAX_ZOOM, 13),

  /** A span narrower than this is one place, not a spread: it is centred instead of fitted. */
  fitMinSpanDeg: num(process.env.EXPO_PUBLIC_FS_FIT_MIN_SPAN_DEG, 0.01),
  /** A live stream the gateway hears nothing about for this long is closed, so it is asked again
   *  sooner. The console keeps the same beat. */
  keepaliveMs: num(process.env.EXPO_PUBLIC_FS_KEEPALIVE_MS, 25_000),

  /** How often a stream is asked for while the camera is still dialling in, and how far apart. */
  startTries: num(process.env.EXPO_PUBLIC_FS_START_TRIES, 3),
  startAgainMs: num(process.env.EXPO_PUBLIC_FS_START_AGAIN_MS, 2_500),

  /** A stream let go waits this long before it is stopped, in case the next screen takes it. */
  stopGraceMs: num(process.env.EXPO_PUBLIC_FS_STOP_GRACE_MS, 1_500),

  /** Tiles that play at once on the fleet grid. Each is a camera sending over its own SIM. */
  gridLive: num(process.env.EXPO_PUBLIC_FS_GRID_LIVE, 4),

  /** Seconds either side of a moment that a clip asked of the SD card covers. */
  clipPadS: num(process.env.EXPO_PUBLIC_FS_CLIP_PAD_S, 30),

  /** Seconds either side of an event that its speed chart reads. */
  chartPadS: num(process.env.EXPO_PUBLIC_FS_CHART_PAD_S, 60),

  /** Days a shared link stays open when nobody picks otherwise. */
  shareDays: num(process.env.EXPO_PUBLIC_FS_SHARE_DAYS, 7),

  /** How long a file already handed to another app stays available through its granted URI. Expo's
   * native share callback gives no recipient-consumption evidence; 24 hours matches its own
   * incoming-share cache policy, after which the OS-managed cache copy is reclaimed. */
  shareFileRetentionMs: num(
    process.env.EXPO_PUBLIC_FS_SHARE_FILE_RETENTION_MS,
    24 * 60 * 60 * 1000,
  ),
} as const;
