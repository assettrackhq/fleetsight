// One fetch for the whole app, against whichever install the phone is signed in to.
import { LIMITS } from '@/config/limits';
import type { Answer, Body, Params, Query, Route, Verb } from './schema';
import { TIME_ZONE_HEADER } from './schema';

// Only the explicitly named unsigned evidence mode overrides ordinary transport.
if (
  typeof __DEV__ !== 'undefined' &&
  __DEV__ &&
  process.env.EXPO_PUBLIC_MOBILE_FIXTURE === 'navigation'
) {
  // Static Metro dependencies stay entirely inside the named development evidence branch, so a
  // release does not even hold their temporary origin, credentials or observation hook.
  require('./fixtures').installFixtureTransport(
    require('./navigation.fixture').createFixtureTransport,
  );
}

/** The server's one error shape, carried as an exception a screen can print. */
export class ApiError extends Error {
  readonly status: number;
  readonly cancelled: boolean;

  constructor(status: number, message: string, cancelled = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.cancelled = cancelled;
  }
}

export interface Options<P extends Route, M extends Verb<P>> {
  params?: Params<P, M>;
  query?: Partial<Record<keyof Query<P, M>, string | number | undefined>>;
  body?: Body<P, M>;
  signal?: AbortSignal;
  /** A `Cookie` header value to send instead of the held one: revoking a session the phone has left. */
  cookie?: string | null;
  /** A named, explicitly cookied write outlives the session but not its normal timeout. */
  independent?: true;
}

// Requests carry the session by hand and never through the platform's cookie jar: the jar cannot be
// emptied from here, so a signed-out phone would stay signed in to whatever the jar kept.
let held: string | null = null;
let sessionRequests = new AbortController();

/** The `Cookie` header value every later request sends; null sends none. */
export const holdCookie = (cookie: string | null): void => {
  held = cookie;
};

/** Ends work belonging to a session or install that is no longer current. */
export const cancelRequests = (): void => {
  sessionRequests.abort();
  sessionRequests = new AbortController();
};

// Read once when the app starts, as the console does: a phone that changes zone keeps one zone for
// every request of a session, rather than asking for half a screen's days in each. A missing or
// incomplete Intl is the same as a missing header: the server answers in UTC instead of locking out
// the viewer.
const phoneZone = (): string | null => {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof zone !== 'string' || !/^[a-z]/i.test(zone)) return null;
    // A runtime's successful construction and reporting can still include an unsupported zone.
    // Keep that malformed value out of headers rather than making an anonymous viewer writable.
    new Intl.DateTimeFormat(undefined, { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
};
const DEVICE_ZONE = phoneZone();

const bare = (base: string): string => base.replace(/\/+$/, '');
const stopped = (): ApiError => new ApiError(0, 'The request was cancelled.', true);

/** A path parameter the route names and the caller did not pass is a bug, not a 404. */
const fill = (path: string, params: Record<string, unknown> | undefined): string =>
  path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params?.[name];
    if (value === undefined || value === null) throw new Error(`${path} needs a ${name}`);
    return encodeURIComponent(String(value));
  });

export const endpoint = (
  base: string,
  path: string,
  params?: Record<string, unknown>,
  query?: Record<string, string | number | undefined>,
): string => {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== '') search.set(name, String(value));
  }
  const tail = search.toString();
  return `${bare(base)}${fill(path, params)}${tail ? `?${tail}` : ''}`;
};

async function request<T, P extends Route, M extends Verb<P>>(
  base: string,
  method: M,
  path: P,
  options: Options<P, M>,
  timed: boolean,
  consume: ((answer: Response) => Promise<T>) | null,
): Promise<T> {
  const give = new AbortController();
  const lifetime = options.independent ? new AbortController() : sessionRequests;
  // Left running once the headers arrive for send(), so a JSON body that stalls is cut off too.
  const timer = timed ? setTimeout(() => give.abort(), LIMITS.timeoutMs) : null;
  const relay = () => give.abort();
  options.signal?.addEventListener('abort', relay);
  lifetime.signal.addEventListener('abort', relay);
  if (options.signal?.aborted || lifetime.signal.aborted) give.abort();
  const cookie = options.cookie === undefined ? held : options.cookie;
  const headers: Record<string, string> = DEVICE_ZONE ? { [TIME_ZONE_HEADER]: DEVICE_ZONE } : {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  let consuming = false;
  // JSON readers are also raced with cancellation: a stalled error body cannot outlive the owner.
  let stopReading = () => {};
  try {
    const answer = await fetch(
      endpoint(base, path, options.params as Record<string, unknown> | undefined, options.query),
      {
        method: String(method).toUpperCase(),
        credentials: 'omit',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: give.signal,
      },
    );
    if (give.signal.aborted) throw stopped();
    consuming = consume !== null;
    const interrupted = consume
      ? new Promise<never>((_, reject) => {
          stopReading = () => reject(stopped());
          give.signal.addEventListener('abort', stopReading, { once: true });
          if (give.signal.aborted) stopReading();
        })
      : null;
    const result =
      consume && interrupted !== null
        ? await Promise.race([consume(answer), interrupted])
        : (answer as T);
    // A runtime response reader may settle despite abort; a late answer never crosses the guard.
    if (give.signal.aborted) throw stopped();
    return result;
  } catch (reason) {
    // Owner cancellation wins over the private deadline, including when a reader throws stopped().
    if (options.signal?.aborted || lifetime.signal.aborted) throw stopped();
    if (give.signal.aborted) throw new ApiError(0, 'The install did not answer in time.');
    if (reason instanceof ApiError) throw reason;
    // A destination or progress callback is not a network failure; let its own error surface.
    if (consuming) throw reason;
    // A refused connection and a wrong URL arrive the same way, and both mean the same thing to
    // somebody standing in a yard: the install is not answering.
    throw new ApiError(0, `Cannot reach ${bare(base)}. ${String(reason)}`);
  } finally {
    // receive() consumes the body before releasing the caller's cancellation relay and its timer.
    give.signal.removeEventListener('abort', stopReading);
    if (timer !== null) clearTimeout(timer);
    options.signal?.removeEventListener('abort', relay);
    lifetime.signal.removeEventListener('abort', relay);
  }
}

/**
 * The raw answer, for callers needing more than JSON: sign-in reads `Set-Cookie`, account deletion
 * gates cleanup on its exact status, and the clip player needs the URL and headers rather than bytes.
 */
export const send = <P extends Route, M extends Verb<P>>(
  base: string,
  method: M,
  path: P,
  options: Options<P, M> = {},
): Promise<Response> => request(base, method, path, options, true, null);

/** A byte consumer with no ordinary request timeout; cancellation stays attached while it reads. */
export const receive = <T, P extends Route, M extends Verb<P>>(
  base: string,
  method: M,
  path: P,
  options: Options<P, M>,
  consume: (answer: Response) => Promise<T>,
  timed = false,
): Promise<T> => request(base, method, path, options, timed, consume);

export const refusal = async (answer: Response): Promise<string> => {
  try {
    const read = (await answer.json()) as { error?: string };
    // The install words its refusals for a log line, lower case; a screen shows them as sentences.
    if (read.error) return read.error.charAt(0).toUpperCase() + read.error.slice(1);
  } catch {
    /* not JSON: the status is all there is to say */
  }
  return `The install refused that (${answer.status}).`;
};

const AGAIN = new Set([408, 429, 500, 502, 503, 504]);

const retryAfter = (answer: Response, attempt: number): number => {
  const said = answer.headers.get('retry-after');
  if (said && /^\d+$/.test(said)) {
    return Math.min(Number(said) * 1000, LIMITS.retryAfterMaxMs);
  }
  if (said) {
    const at = Date.parse(said);
    if (Number.isFinite(at)) {
      return Math.min(Math.max(0, at - Date.now()), LIMITS.retryAfterMaxMs);
    }
  }
  return LIMITS.retryPauseMs * attempt;
};

const pause = (ms: number, signal: AbortSignal | undefined, lifetime: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    let settled = false;
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      lifetime.removeEventListener('abort', stop);
    };
    const stop = () => {
      if (settled) return;
      settled = true;
      finish();
      reject(stopped());
    };
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      finish();
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
    lifetime.addEventListener('abort', stop, { once: true });
    if (signal?.aborted || lifetime.aborted) stop();
  });

export async function call<P extends Route, M extends Verb<P>>(
  base: string,
  method: M,
  path: P,
  options: Options<P, M> = {},
): Promise<Answer<P, M>> {
  const read = String(method).toUpperCase() === 'GET';
  const attempts = read ? Math.max(1, Math.floor(LIMITS.readAttempts)) : 1;
  const lifetime = options.independent ? new AbortController() : sessionRequests;
  for (let attempt = 1; ; attempt += 1) {
    let consumed: { answer: Response; read?: Answer<P, M>; failure?: string };
    try {
      consumed = await request(base, method, path, options, true, async (answer) => {
        const terminal = !read || !AGAIN.has(answer.status) || attempt === attempts;
        // Both success and final refusal bodies share fetch's caller/session cancellation scope.
        if (answer.ok && answer.status !== 204) {
          return { answer, read: (await answer.json()) as Answer<P, M> };
        }
        return { answer, failure: terminal ? await refusal(answer) : undefined };
      });
    } catch (reason) {
      const more = reason instanceof ApiError && reason.status === 0 && !reason.cancelled;
      if (!read || !more || attempt === attempts) throw reason;
      await pause(LIMITS.retryPauseMs, options.signal, lifetime.signal);
      continue;
    }
    const { answer, read: parsed } = consumed;
    if (answer.ok) return parsed as Answer<P, M>;
    if (consumed.failure !== undefined) throw new ApiError(answer.status, consumed.failure);
    await pause(retryAfter(answer, attempt), options.signal, lifetime.signal);
  }
}
