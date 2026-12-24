// Request bodies, what one request to /v1/mcp may carry and how much the request log keeps of
// refusals. Part of the `limits` table, kept apart only for its length.

import { num } from './env.js';
import { HOUR_MS, MINUTE_MS, SECOND_MS } from './time.js';

export const apiLimits = {
  http: {
    /// Protects the server: a larger body is refused with 413 before any route reads it. Every
    /// route here parses its whole JSON body in memory; a dashboard or brand image is well under
    /// this, while ingest, MCP and tachograph uploads keep their own larger ceilings.
    bodyBytes: num('FS_BODY_MAX_MB', 1) * 1024 * 1024,
    /// Protects the server: a client has this long to finish its request line and headers. Thirty
    /// seconds leaves room for a busy mobile network without holding a socket open indefinitely.
    headersTimeout: num('FS_HTTP_HEADERS_TIMEOUT_SECONDS', 30) * SECOND_MS,
    /// Protects the server: the whole request, body included, has this long to arrive. Five minutes
    /// admits the proxy's 64 MB body over a 256 KB/s link in just over four minutes, with time for
    /// connection overhead. Node stops receiving at the deadline; it does not cut off a long response
    /// already being sent.
    requestTimeout: num('FS_HTTP_REQUEST_TIMEOUT_SECONDS', 5 * 60) * SECOND_MS,
    /// Protects the server: an idle kept-alive connection is closed after this. Caddy closes its
    /// side at 60 seconds, and the extra 15 makes sure it reuses connections before Node closes.
    keepAliveTimeout: num('FS_HTTP_KEEP_ALIVE_TIMEOUT_SECONDS', 75) * SECOND_MS,
  },
  api: {
    /// Protects the server: a longer body is refused. The MCP transport's own ceiling, which it
    /// does not apply to a body handed to it parsed.
    body: num('FS_API_BODY', 4 * 1024 * 1024),
    /// Protects the server: a longer batch is refused, so one request the rate limit counts once
    /// cannot write any number of log rows. The transport refuses past 100 on its own.
    batch: num('FS_API_BATCH', 50),
    /// Protects the database from a dead or throttled key: rows past it in a minute are not written,
    /// and the requests are refused all the same. One a second is enough to see what it is doing.
    refusedRows: num('FS_API_REFUSED_ROWS', 60),
    /// Protects the server: every range of a key is compared on each of its requests, and a longer
    /// list is refused. Room for an office, its VPN and a cloud region.
    keyRanges: num('FS_API_KEY_RANGES', 50),
    /// Protects the server: a longer list is refused before it is read. As many as there are codes.
    keyCountries: num('FS_API_KEY_COUNTRIES', 250),
    /// Product threshold: how often owners are mailed about a key used from a new country, one letter
    /// a person each time. Twelve an hour leave room for alarms under `mail.perAddress`, which
    /// counts a letter the relay refused too.
    noticeEvery: num('FS_API_NOTICE_MINUTES', 5) * MINUTE_MS,
    /// Product threshold: a notice the relay has not taken for this long is dropped. Three days
    /// outlast a weekend's outage, and later than that the letter is no longer news.
    noticeAge: num('FS_API_NOTICE_HOURS', 72) * HOUR_MS,
  },
};
