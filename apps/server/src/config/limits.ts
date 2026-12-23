// Every threshold an owner might want moved — how long a pull may wait, what counts as
// moving, how many rows a page holds — in one table, each with its own FS_ variable.

import { TRIP_RANGES } from '@routly/contract';
import { accessLimits } from './accessLimits.js';
import { apiLimits } from './apiLimits.js';
import { num, within } from './env.js';
import { gatewayLimits } from './gatewayLimits.js';
import { hotspotLimits } from './hotspotLimits.js';
import { keepLimits } from './keepLimits.js';
import { notifyLimits } from './notifyLimits.js';
import { sensorLimits } from './sensorLimits.js';
import { shapeLimits } from './shapeLimits.js';
import { tachoLimits } from './tachoLimits.js';
import { DAY_MS, HOUR_MS, MINUTE_MS, SECOND_MS } from './time.js';
import { weatherLimits } from './weatherLimits.js';

/**
 * What belongs here and what does not. A number is a limit when an install could reasonably want
 * it different: a yard full of forklifts calls three km/h moving, a fleet of coaches does not. A
 * number that is arithmetic (`DAY_MS`), a wire constant (the TOTP step, which RFC 6238 fixes at
 * thirty seconds) or a stored-data parameter (the length of a scrypt key, which every existing
 * password hash was written against) is none of this install's business and stays where it is used.
 */
export const limits = {
  ...notifyLimits,
  ...accessLimits,
  ...apiLimits,
  ...sensorLimits,
  ...shapeLimits,
  ...tachoLimits,
  ...gatewayLimits,
  ...hotspotLimits,
  ...keepLimits,
  ...weatherLimits,
  /// What the board calls a unit, and when it gives up on one.
  units: {
    offlineAfter: num('FS_OFFLINE_AFTER_MINUTES', 10) * MINUTE_MS,
    /// From here to `silenceEnds`, and `idleShortest`, the trip settings a unit starts with; each
    /// unit may set its own, and an install's value outside what a unit may set stops the start.
    /// The moving speed is the trip and stop calculators' floor too, so the list and the trips
    /// never disagree.
    movingKmh: within('FS_MOVING_KMH', 3, TRIP_RANGES.movingKmh),
    /// How long a unit may stand still and still be on its trip: a light, a gate, a drop-off. The
    /// trip calculator closes the trip after it, and a unit's status turns from stopped to parked
    /// with it, so the list and the trips never disagree about whether a journey has ended.
    stillInTrip: within('FS_TRIP_STILL_SECONDS', 120, TRIP_RANGES.stillSeconds) * SECOND_MS,
    /// How long the ignition and the speed have to hold before a trip opens, how short a closed one
    /// may be, and how little ground it may cover: a yard shunt is not a journey.
    tripMinMoving:
      within('FS_TRIP_MIN_MOVING_SECONDS', 60, TRIP_RANGES.minMovingSeconds) * SECOND_MS,
    tripShortest: within('FS_TRIP_SHORTEST_SECONDS', 120, TRIP_RANGES.shortestSeconds) * SECOND_MS,
    tripLeastKm: within('FS_TRIP_LEAST_KM', 0.3, TRIP_RANGES.leastKm),
    /// The shortest idle that counts: the engine's own idle minimum, so a wait at a light is none.
    idleShortest:
      within('FS_IDLE_SHORTEST_SECONDS', 300, TRIP_RANGES.idleShortestSeconds) * SECOND_MS,
    /// How long an idling engine may read as moving and still be the same idle: a GPS speed spike on
    /// a standing vehicle, or a pull-forward in a queue. The window runs from the last idle message
    /// to the next one, so it has to cover one reporting interval past the blip itself.
    idleBlip: num('FS_IDLE_BLIP_SECONDS', 60) * SECOND_MS,
    /// A silence between two fixes this long ends whatever was open before it. A shorter one is a
    /// tunnel or a slow uplink, so the sweeper also waits this long behind the wall clock before it
    /// closes a trip for want of messages.
    silenceEnds: within('FS_SILENCE_ENDS_TRIP_MINUTES', 15, TRIP_RANGES.gapMinutes) * MINUTE_MS,
    /// A fix that implies this speed from the one before it is a bad fix, not a journey.
    jumpKmh: num('FS_JUMP_KMH', 300),
    /// A fix stamped further ahead of this server's clock is a receiver whose clock is wrong. It is
    /// stored as a bad fix: taken as the unit's latest, it would make every true fix after it late.
    fixAhead: num('FS_FIX_AHEAD_MINUTES', 5) * MINUTE_MS,
    /// How many newest messages per unit the reads for the last message stamped in time look
    /// through, protecting the ingest transaction and a recompute from walking a whole history
    /// whose clock runs ahead: each unit costs at most this many rows of the (ident, at) index per
    /// batch, and an in-time message older than them is not looked past, so the read answers none.
    inTimeLookback: Math.max(1, Math.trunc(num('FS_IN_TIME_LOOKBACK', 50))),
    /// Stored messages a recompute holds in memory at once. A recompute walks every message the
    /// install keeps for the unit, a chunk at a time, so this bounds the heap, never the reach.
    replayChunk: Math.max(1, num('FS_REPLAY_CHUNK_MESSAGES', 5000)),
    /// Chunks one sweep recomputes before it closes trips and checks connections; the rest waits
    /// for the next sweep at its cursor. Bounds how long a backlog holds those up, never the reach.
    /// A unit's live fixes wait behind its own recompute, so its status and open trip stand still
    /// until it ends: a fix a second over 90 days kept is about sixteen sweeps, some 80 minutes.
    replayChunksPerSweep: Math.max(1, num('FS_REPLAY_CHUNKS_PER_SWEEP', 100)),
    /// A recompute that fails this many sweeps in a row is failing on the data, not on a passing
    /// fault: five sweeps is twenty-five minutes, longer than a database restart takes.
    replayMostFailures: Math.max(1, num('FS_REPLAY_MOST_FAILURES', 5)),
    /// How often the sweeper closes what went quiet and replays late batches. The Monitoring
    /// screen reloads on about this order.
    sweepEvery: num('FS_INTERVAL_SWEEP_MINUTES', 5) * MINUTE_MS,
    /// The most rows one import of units may carry.
    importRows: num('FS_UNIT_IMPORT_ROWS', 500),
    /// How many days back a unit's SIM data is shown, one bar a day.
    usageDays: num('FS_SIM_USAGE_DAYS', 30),
  },

  /// When a camera the gateway said was connected is taken for gone without being told so. The
  /// gateway reports a connected camera at least once per idle timeout, so past that and a grace
  /// its session is closed, or the gateway itself is.
  connection: {
    sessionIdle: num('FS_SESSION_IDLE_MINUTES', 10) * MINUTE_MS,
    /// At least a minute: the gateway reports activity at most once a minute, and only on traffic,
    /// so two reports may sit a minute plus a heartbeat apart.
    reportGrace: Math.max(1, num('FS_CAMERA_REPORT_GRACE_MINUTES', 2)) * MINUTE_MS,
    sweepEvery: num('FS_CONNECTION_SWEEP_SECONDS', 60) * SECOND_MS,
  },

  /// What the gateway may hand over in one batch. The whole body is held in memory before its
  /// signature can be checked, so this is the only thing standing between an unauthenticated
  /// caller and the heap of a single-process install.
  ingest: {
    mostBytes: num('FS_INGEST_MOST_MB', 8) * 1024 * 1024,
    /// Rows one insert or update statement carries: a statement holds at most 65535 parameters, and
    /// the widest row here binds about thirty. Held to 1..2000 so a mistyped value cannot reach it.
    rowsPerInsert: Math.min(2000, Math.max(1, Math.trunc(num('FS_INGEST_ROWS_PER_INSERT', 1000)))),
    /// Devices nobody has created that one process remembers when the install drops their rows;
    /// protects memory from idents a sender invents.
    unclaimedKept: num('FS_INGEST_UNCLAIMED_KEPT', 1024),
  },
  /// The queue between a gateway's batch and the engine.
  intake: {
    /// A batch is applied as soon as it is queued; this tick only picks up what a restart or a
    /// failed try left behind.
    every: num('FS_INTAKE_EVERY_SECONDS', 10) * SECOND_MS,
    /// A batch that fails this often is set aside. With the waits doubling up to `longestWait`,
    /// twelve tries span about an hour: a database away that long is an outage, not a bad batch.
    mostTries: num('FS_INTAKE_MOST_TRIES', 12),
    longestWait: num('FS_INTAKE_LONGEST_WAIT_SECONDS', 600) * SECOND_MS,
    /// Batches the job looks at past one held back, looking for one of another unit.
    scan: num('FS_INTAKE_SCAN', 200),
  },

  /// A live recording: every camera of a unit filmed together until somebody stops it.
  recording: {
    /// The console stops one at this length, and one it lost track of is read as this long.
    longest: num('FS_RECORDING_LONGEST_MINUTES', 30) * MINUTE_MS,
  },

  /// Pulling footage off a camera's card: how long one may take, and how hard we try.
  footage: {
    /// Played back at the speed it was filmed, so a long window holds the camera's link that long.
    longestPull: num('FS_PULL_LONGEST_MINUTES', 5) * MINUTE_MS,
    /// How much of the card a viewer's Watch from card plays before the camera hangs up by itself.
    watchFromCard: num('FS_CARD_WATCH_MINUTES', 10) * MINUTE_MS,
    /// A 'now' pull of a minute or two lands within a few minutes on a modem; a 'when_online' one
    /// can wait for a parked night.
    nowDeadline: num('FS_PULL_NOW_DEADLINE_MINUTES', 5) * MINUTE_MS,
    linkDeadline: num('FS_PULL_LINK_DEADLINE_HOURS', 24) * HOUR_MS,
    /// A camera that refuses this many times is not going to answer the next one.
    refusals: num('FS_PULL_REFUSALS', 5),
    /// One camera at a time is the point of the queue; this is how many it starts per sweep.
    perRun: num('FS_PULL_PER_RUN', 8),
    dispatchEvery: num('FS_PULL_DISPATCH_SECONDS', 10) * SECOND_MS,
    /// A fix this long before a moment still says where the unit was: a parked camera reports
    /// rarely, and a card or a file named after a place it left minutes ago would mislead.
    fixBefore: num('FS_FIX_BEFORE_MINUTES', 10) * MINUTE_MS,
  },

  /// Everything one incident is answered with, gathered as one file.
  incident: {
    /// The track either side of the event: enough to see what led to it and what followed.
    trackMinutes: num('FS_PACKAGE_TRACK_MINUTES', 10),
    /// Positions in one package. A stuck device must not turn a package into a database dump.
    trackRows: num('FS_PACKAGE_TRACK_ROWS', 5000),
    /// Hashing is read of the whole file; past this the package names the clip without its hash.
    hashMostBytes: num('FS_PACKAGE_HASH_MB', 512) * 1024 * 1024,
  },

  /// Handing a clip to somebody outside.
  shares: {
    defaultDays: num('FS_SHARE_DEFAULT_DAYS', 7),
    mostDays: num('FS_SHARE_MOST_DAYS', 30),
    /// How long one correct password buys, whatever is left of the link's own life.
    watchGrant: num('FS_SHARE_WATCH_HOURS', 6) * HOUR_MS,
    /// The route and the charts beside a shared clip reach this far either side of its files.
    context: num('FS_SHARE_CONTEXT_MINUTES', 1) * MINUTE_MS,
    /// How far ahead of ours a caller's clock may sit when it names the moment a link ends.
    clockSlack: num('FS_SHARE_CLOCK_SLACK_SECONDS', 60) * SECOND_MS,
  },

  /// How much of a list an answer carries. `most` is what a caller may ask for, not what it gets.
  pages: {
    /// The deepest page a pager may ask for; a deeper offset is a scan the console never needs.
    most: num('FS_PAGE_MOST_NUMBER', 100_000),
    events: { size: num('FS_PAGE_EVENTS', 50), most: num('FS_PAGE_EVENTS_MOST', 200) },
    media: { size: num('FS_PAGE_MEDIA', 24), most: num('FS_PAGE_MEDIA_MOST', 100) },
    /// The pull queue and the share links: what a person made, so a page holds a screen of it.
    listing: { size: num('FS_PAGE_LISTING', 100), most: num('FS_PAGE_LISTING_MOST', 200) },
    audit: { size: num('FS_PAGE_AUDIT', 50), most: num('FS_PAGE_AUDIT_MOST', 200) },
    apiRequests: {
      size: num('FS_PAGE_API_REQUESTS', 50),
      most: num('FS_PAGE_API_REQUESTS_MOST', 200),
    },
    deviceLog: { size: num('FS_PAGE_DEVICE_LOG', 50), most: num('FS_PAGE_DEVICE_LOG_MOST', 200) },
    /// A window a model can walk without being handed a fleet's worth of rows in one answer.
    mcp: { size: num('FS_PAGE_MCP', 50), most: num('FS_PAGE_MCP_MOST', 500) },
  },

  /// How often `routly call` asks again when a read did not reach the server, and how long it
  /// waits before the first retry; each wait doubles. A write is never sent twice.
  cli: { retries: num('FS_CLI_RETRIES', 2), backoff: num('FS_CLI_BACKOFF_MS', 500) },

  /// The morning digest: a week reads as one, and a month of counts is the most one ask reaches.
  digest: {
    defaultDays: num('FS_DIGEST_DEFAULT_DAYS', 7),
    mostDays: num('FS_DIGEST_MOST_DAYS', 31),
  },

  /// How many days the day strip counts in one ask: a handful of indexed counts each.
  days: { longest: (num('FS_DAY_STRIP_DAYS', 31) - 1) * DAY_MS },

  /// The longest stretch one unit's trip list covers: each trip looks up two addresses.
  trips: {
    longestWindow: num('FS_TRIPS_WINDOW_DAYS', 31) * DAY_MS,
    /// Positions one track answers with. The map draws a line, not a table, and a stuck device
    /// writing ten a second would otherwise hand a year of itself to the browser in one read.
    trackRows: num('FS_TRACK_ROWS', 20000),
    /// A trip's CO2 is its distance at this rate: a diesel van's, until units carry their own.
    co2GramsPerKm: num('FS_CO2_GRAMS_PER_KM', 180),
    /// A trip measures by its Mileage counter only while the counter reads within this ratio of the
    /// GPS distance either way, give or take `counterGpsSlackKm`: GPS cuts corners and loses tunnels;
    /// a counter far above it was reset or misread, one far below was read only part of the way, and
    /// GPS stands. The slack lets a short trip's few hundred metres of GPS through.
    counterGpsRatio: num('FS_COUNTER_GPS_RATIO', 1.5),
    counterGpsSlackKm: num('FS_COUNTER_GPS_SLACK_KM', 1),
    /// A card outside any trip lists the other cards of its unit this far either side of it.
    relatedEitherSide: num('FS_RELATED_EVENTS_SECONDS', 60) * SECOND_MS,
  },

  /// Who passed a place: the widest circle and the longest window one search may ask about.
  passes: {
    widestM: num('FS_PASSES_RADIUS_M', 2000),
    longestWindow: num('FS_PASSES_WINDOW_HOURS', 24) * HOUR_MS,
  },

  /// Media in object storage. A clip's body may take as long as the link needs; the wait for
  /// response headers is bounded per attempt, and a PUT gets extra time for its body at an assumed
  /// slowest link of 128 KB/s. Twenty seconds is short because a person waits on this, and the
  /// expiry sweep holds a row lock and a database connection while it deletes.
  media: {
    s3HeaderTimeout: num('FS_S3_HEADER_TIMEOUT_SECONDS', 20) * SECOND_MS,
    /// Files whose size an export or package asks for at once; bounds the burst, keeps the order.
    sizeAtOnce: Math.max(1, Math.trunc(num('FS_MEDIA_SIZE_AT_ONCE', 16))),
  },

  /// The connection pool to Postgres. Every statement of a request waits for one, so a pool that is
  /// too small queues requests and one that is too large exhausts the server's own connections.
  database: {
    poolMax: num('FS_DB_POOL_MAX', 10),
    /// A second pool beside it for the lookups that run past row-level security (a session, a key),
    /// short and one or two a request, so they never reset the scope of the connections above.
    systemPoolMax: num('FS_DB_SYSTEM_POOL_MAX', 3),
    /// A connection nobody asked for in this long is closed, so a quiet install holds none.
    poolIdle: num('FS_DB_POOL_IDLE_SECONDS', 30) * SECOND_MS,
    /// How long a request waits for a free connection before it fails instead of hanging.
    poolWait: num('FS_DB_POOL_WAIT_SECONDS', 5) * SECOND_MS,
  },

  /// Stopping the process. Docker sends SIGKILL ten seconds after SIGTERM, so requests in flight
  /// get this long and an open event stream is cut after it.
  shutdown: { grace: num('FS_SHUTDOWN_GRACE_SECONDS', 8) * SECOND_MS },

  /// The public services a unit's page reads from: the VIN decoder and the reverse geocoder.
  lookups: {
    vinDeadline: num('FS_VIN_DEADLINE_SECONDS', 8) * SECOND_MS,
    /// A burst (a whole day of trips) beyond this is dropped; those spots are asked again next read.
    geocodeQueue: num('FS_GEOCODE_QUEUE', 200),
    /// The public OpenStreetMap service allows one request a second; a geocoder of the install's
    /// own (FS_GEOCODER_URL) may take them as fast as it answers.
    geocodeGap: num('FS_GEOCODE_GAP_MS', 1100),
  },

  /// Calls one caller may make, counted in the process rather than at the proxy: stock Caddy has
  /// no rate limiter, and the gateway reaches the server without passing through one at all.
  edge: {
    /// A console screen opens a dozen calls and a person moves around; this is a ceiling on a
    /// script, not on a user.
    calls: num('FS_EDGE_CALLS', 1200),
    /// The gateway is one caller for a whole fleet, and a fleet reports constantly.
    ingestCalls: num('FS_EDGE_INGEST_CALLS', 6000),
    /// A video wall asks for a playlist and a segment about every second per tile: sixteen tiles
    /// are near two thousand calls a minute from one person.
    liveCalls: num('FS_EDGE_LIVE_CALLS', 12000),
    window: num('FS_EDGE_WINDOW_SECONDS', 60) * SECOND_MS,
    /// Proxies in front of the server that append to X-Forwarded-For. At 0 the socket's peer is the
    /// caller and forwarded headers are ignored; at N the N-th entry from the right is.
    trustedProxies: num('FS_TRUSTED_PROXIES', 0),
  },

  /// The stream the console listens on, and what it is allowed to say over it.
  stream: {
    /// A comment down the wire this often. A proxy with an idle timeout closes a stream that says
    /// nothing, and the console cannot tell that from a server that went away.
    heartbeat: num('FS_STREAM_HEARTBEAT_SECONDS', 25) * SECOND_MS,
    /// Positions arrive by the batch and several batches a second; a screen redrawn that often is
    /// the jitter this stream exists to remove. Every signal but an alarm waits out this window and
    /// goes once.
    coalesce: num('FS_STREAM_COALESCE_SECONDS', 2) * SECOND_MS,
    /// Alarms go one by one, because each is its own notification — until this many in one window.
    /// Past that a camera is uploading its card, and that is one thing to look at, not thirty.
    mostAlarms: num('FS_STREAM_MOST_ALARMS', 5),
    /// Open streams at once. One console tab holds one, so this is a ceiling on tabs, not on
    /// people, and it is here so a client reconnecting in a loop cannot take the process down.
    mostListeners: num('FS_STREAM_MOST_LISTENERS', 200),
    /// And how many of those one person may hold, so that one signed-in account cannot spend the
    /// whole ceiling and leave the rest of the install without a stream.
    mostPerPerson: num('FS_STREAM_MOST_PER_PERSON', 8),
  },

  /// The console's own shapes.
  console: {
    /// A live wall is what one screen can decode; past this the browser, not the server, gives.
    mostTiles: num('FS_MOST_TILES', 16),
  },

  /// What one report may be asked to count. The window is open on purpose (All time is a question
  /// people ask), so the bound is on the buckets a grain cuts it into: what the engine holds.
  reports: {
    mostBuckets: num('FS_REPORT_MOST_BUCKETS', 20000),
    /// Loaders and dense reports walk every day of a window, whatever grain it is cut at.
    mostDays: num('FS_REPORT_MOST_DAYS', 7320),
  },

  /// A saved dashboard: how much of one an install allows.
  dashboards: {
    /// A third level of grouping is a report of its own.
    groupLevels: num('FS_GROUP_LEVELS', 2),
    /// One screen's worth of widgets. Past this a dashboard is two dashboards.
    widgets: num('FS_DASHBOARD_WIDGETS', 24),
    /// What a widget's own query may carry back before it is a download and not a screen.
    widgetRows: num('FS_WIDGET_ROWS', 500),
    /// Views of a unit's General, over all units and groups. Protects the server: they are one
    /// row, read whole by every unit's page. Room for a few per group and for the odd unit's own.
    unitViews: num('FS_UNIT_VIEWS', 100),
  },

  /// What is kept of text that came from outside.
  text: {
    /// A name is a label, not a document.
    longestName: num('FS_LONGEST_NAME', 80),
    /// How much of a camera's complaint is quoted back into a row an operator will read.
    errorExcerpt: num('FS_ERROR_EXCERPT', 200),
    /// Why a clip is held: a sentence or two, enough to recognise the case a year later.
    reason: num('FS_LONGEST_REASON', 400),
    /// What an operator writes on a moment of footage.
    note: num('FS_LONGEST_NOTE', 2000),
  },

  /// What an organisation may put in its brand.
  brand: {
    // note: one logo as uploaded rides on every settings read as a data URL; a CDN file is the upgrade path.
    imageBytes: num('FS_BRAND_IMAGE_BYTES', 200_000),
    /// A sign-in heading or welcome line, a sentence.
    longestLine: num('FS_BRAND_LONGEST_LINE', 160),
  },
} as const;
