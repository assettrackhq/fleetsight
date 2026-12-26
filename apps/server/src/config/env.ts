// The install's own settings read from the environment, parsed once at start:
// secrets, paths and ports. Tunable thresholds live next door in limits.ts.
// A missing ingest secret stops the process at start rather than at the first batch.
export function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) throw new Error(`${name} is not a number: ${raw}`);
  return parsed;
}

/// A number that must fall in a range, rounded first when it is a whole one: a default every unit
/// answers with, which the contract refuses outside the range, so the process stops at start.
export function within(
  name: string,
  fallback: number,
  range: { min: number; max: number; whole: boolean },
): number {
  const value = num(name, fallback);
  const read = range.whole ? Math.round(value) : value;
  if (read < range.min || read > range.max)
    throw new Error(`${name} is ${value}; it must be from ${range.min} to ${range.max}`);
  return read;
}

/// A comma-separated list; empty or unset is the fallback.
export function list(name: string, fallback: string[]): string[] {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  return raw
    .split(',')
    .map((one) => one.trim())
    .filter(Boolean);
}

/// Compose hands the role password over separately: interpolation cannot percent-encode URL
/// userinfo. An explicit URL password instead would silently disagree with the role's password.
export function databaseUrl(connection: string, password: string): string {
  if (password === '') return connection;
  let url: URL;
  try {
    url = new URL(connection);
  } catch {
    throw new Error('FS_DATABASE_URL must be a URL when FS_DB_APP_PASSWORD is set');
  }
  if (url.username === '' || url.password !== '')
    throw new Error('FS_DB_APP_PASSWORD requires FS_DATABASE_URL with a user and no password');
  url.password = encodeURIComponent(password);
  return url.toString();
}

function endpointWithScheme(value: string): string {
  const endpoint = value.trim();
  if (!endpoint) return '';
  return endpoint.includes('://') ? endpoint : `https://${endpoint}`;
}

const RESERVED = /(^|[.@/])(localhost|(example|test|invalid|local)|example\.(com|net|org))$/i;

/// How a service that asks for one can reach the owner: an email address or an https:// page. A
/// value that is neither stops the start, and is not repeated, since a log may be read by others.
export function contact(name: string): string {
  const value = process.env[name]?.trim() ?? '';
  if (!value) return '';
  const plain = value.length <= 200 && /^[\x21-\x7e]+$/.test(value);
  const email = /^[^\s@()<>,;:"\\/[\]]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.exec(value)?.[1];
  const page = /^https:\/\//i.test(value) && URL.canParse(value) ? new URL(value) : null;
  const host = email ?? (page?.username || page?.password ? undefined : page?.hostname);
  if (!plain || !host?.includes('.') || RESERVED.test(host))
    throw new Error(`${name} must be one real email address or one https:// address`);
  return value;
}

/// The shortest FS_SECRET_KEY infra/sealed.ts seals under: AES-256 takes a 32-byte key, and the
/// passphrase is hashed down to it, so a shorter one adds no entropy worth keeping. An install
/// with no key at all still runs without TachoSync; a set but short one stops the start.
export const SECRET_KEY_MIN = 32;

const secretKey = process.env.FS_SECRET_KEY ?? '';
if (secretKey !== '' && secretKey.length < SECRET_KEY_MIN)
  throw new Error(`FS_SECRET_KEY must be at least ${SECRET_KEY_MIN} characters`);

/// An http(s) origin, or empty. A relative or javascript: value must stop the start rather than
/// fail later in a letter or a passkey dialog; the value is not repeated in the error.
function parseConsoleUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  let protocol = '';
  try {
    protocol = new URL(value).protocol;
  } catch {
    protocol = '';
  }
  if (protocol !== 'http:' && protocol !== 'https:')
    throw new Error('FS_CONSOLE_URL must be an http:// or https:// address');
  return value;
}

/// The install's own public origin, as a client outside reaches it: `https://fleet.example.com`.
/// Only an origin, because a path, query, fragment or userinfo would make the address something
/// other than this install. Empty leaves the request's Host as the address, which the proxy's
/// forwarded scheme can dress as https.
function parsePublicOrigin(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('FS_PUBLIC_URL must be an http:// or https:// origin');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('FS_PUBLIC_URL must be an http:// or https:// origin');
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('FS_PUBLIC_URL must be an http:// or https:// origin, with no path or query');
  return url.origin;
}

export const env = {
  port: num('FS_PORT', 5181),
  /// The address a client outside reaches this install at. Empty falls back to the Host header,
  /// with the scheme X-Forwarded-Proto names when a proxy sets one.
  publicOrigin: parsePublicOrigin(process.env.FS_PUBLIC_URL ?? ''),
  /// A Postgres connection string. Empty runs Postgres inside the process (PGlite) on the folder
  /// below, which suits a laptop or a small fleet; a test run keeps it in memory.
  databaseUrl: databaseUrl(process.env.FS_DATABASE_URL ?? '', process.env.FS_DB_APP_PASSWORD ?? ''),
  databaseDir: process.env.FS_DATABASE_DIR ?? (process.env.VITEST ? 'memory://' : 'var/pg'),
  mediaDir: process.env.FS_MEDIA_DIR ?? 'media',
  /// Object storage for clips and tachograph files, shared with the gateway: an empty bucket keeps
  /// them under `mediaDir` on this disk. Same names and defaults as the gateway.
  s3Bucket: process.env.FS_S3_BUCKET ?? '',
  s3Endpoint: endpointWithScheme(process.env.FS_S3_ENDPOINT ?? ''),
  s3Region: process.env.FS_S3_REGION || 'eu-central-1',
  s3Key: process.env.FS_S3_KEY ?? '',
  s3Secret: process.env.FS_S3_SECRET ?? '',
  /// Where the gateway writes live playlists and segments: <ident>/<channel>/index.m3u8.
  /// The two containers share this directory; nothing else reads it.
  liveDir: process.env.FS_LIVE_DIR ?? 'var/live',
  consoleDir: process.env.FS_CONSOLE_DIR ?? '',

  /// The gateway signs every batch with this. Empty refuses every batch: an install with no
  /// secret has nothing to check one against.
  ingestSecret: process.env.FS_INGEST_SECRET ?? '',
  /// Says out loud that this install takes batches nobody signed, which is only ever right on a
  /// laptop. An empty secret on its own is refused rather than quietly trusted.
  unsignedIngest: process.env.FS_INGEST_UNSIGNED === 'yes',
  /// A demo stand that keeps driving: the server goes on feeding the fleet `routly demo` made,
  /// as its cameras would. Nothing else reads it, and a real install leaves it unset.
  demoLive: process.env.FS_DEMO_LIVE === 'yes',

  /// Live view and camera commands go through the gateway's own API, not the cameras.
  gatewayUrl: process.env.FS_GATEWAY_URL ?? '',
  gatewayToken: process.env.FS_GATEWAY_TOKEN ?? '',

  /// What the camera is told to connect to. Shown in settings so the installer can read it
  /// off the screen instead of out of a compose file.
  publicHost: process.env.FS_PUBLIC_HOST ?? '',
  /// The ports deploy/compose.yaml publishes for the gateway, under the same variables.
  cameraPorts: {
    jt808: num('FS_JT808_PORT', 8808),
    teltonika: num('FS_TELTONIKA_PORT', 5027),
    n9m: num('FS_N9M_PORT', 8810),
    attachments: num('FS_ATTACH_PORT', 8809),
    video: num('FS_MEDIA_TCP_PORT', 1078),
    ftp: num('FS_FTP_PORT', 8821),
    ftpPassive: `${num('FS_FTP_PASSIVE_FROM', 8830)}-${num('FS_FTP_PASSIVE_TO', 8840)}`,
  },

  /// Turns a position into a street address (Nominatim's reverse API). Empty switches it off,
  /// and tests never reach the internet, so the default is off under vitest.
  geocoderUrl:
    process.env.FS_GEOCODER_URL ??
    (process.env.VITEST ? '' : 'https://nominatim.openstreetmap.org'),

  /// Reads a VIN into make, model and year (NHTSA's vPIC). Empty switches it off; off under vitest.
  vinDecoderUrl:
    process.env.FS_VIN_DECODER_URL ??
    (process.env.VITEST ? '' : 'https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues'),

  /// Who MET Norway can write to about this install's requests. Setting it accepts their terms and
  /// turns on the weather of events, those of the last cutoff included; empty, the default, asks
  /// for nothing.
  weatherContact: contact('FS_WEATHER_CONTACT'),

  /// A country database in MaxMind's format, on this machine: DB-IP Lite in the server image, or the
  /// operator's own. Empty leaves the country of every API request unknown.
  geoipDb: process.env.FS_GEOIP_DB ?? '',

  /// Seals third-party keys stored in the database (TachoSync's, so far). Any string of 32
  /// characters or more; empty means no such key can be stored. Changing it loses the stored keys.
  secretKey,

  /// Teltonika TachoSync's REST API, where remote tachograph downloads are pulled from. Empty
  /// switches the import off; off under vitest.
  tachoSyncUrl:
    process.env.FS_TACHOSYNC_URL ?? (process.env.VITEST ? '' : 'https://api.tacho.teltonika.lt'),

  /// The relay letters are handed to, as one URL: `smtps://user:pass@host:465` or
  /// `smtp://host:587`. Empty switches mail off, and both callers have somewhere else to go: an
  /// invitation is still a link the inviter copies, and an alert is still a card on Events.
  smtpUrl: process.env.FS_SMTP_URL ?? '',
  /// The address letters come from. Mail stays off until it is set, because a relay refuses an
  /// envelope sender it does not own and a letter that bounces is worse than no letter.
  mailFrom: process.env.FS_MAIL_FROM ?? '',
  /// Where a link in a letter points. The console's own origin is unknown to a job, which has no
  /// request to read it off; empty means an alert letter names the card without linking it.
  consoleUrl: parseConsoleUrl(process.env.FS_CONSOLE_URL ?? ''),

  /// pino's levels: `debug` adds every accepted ingest batch, `warn` keeps only refusals and
  /// failures. The suite is silent unless a test run asks otherwise.
  logLevel: process.env.FS_LOG_LEVEL ?? (process.env.VITEST ? 'silent' : 'info'),
  /// A Sentry or GlitchTip DSN. Empty reports failures to the log alone.
  sentryDsn: process.env.FS_SENTRY_DSN ?? '',

  sessionTtlDays: num('FS_SESSION_TTL_DAYS', 30),
  retentionDays: num('FS_RETENTION_DAYS', 90),
  secureCookie: process.env.FS_SECURE_COOKIE !== 'false',
} as const;
