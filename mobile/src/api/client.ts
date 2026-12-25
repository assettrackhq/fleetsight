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

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export interface Options<P extends Route, M extends Verb<P>> {
  params?: Params<P, M>;
  query?: Partial<Record<keyof Query<P, M>, string | number | undefined>>;
  body?: Body<P, M>;
  signal?: AbortSignal;
  /** A `Cookie` header value to send instead of the held one: revoking a session the phone has left. */
  cookie?: string | null;
}

// Requests carry the session by hand and never through the platform's cookie jar: the jar cannot be
// emptied from here, so a signed-out phone would stay signed in to whatever the jar kept.
let held: string | null = null;

/** The `Cookie` header value every later request sends; null sends none. */
export const holdCookie = (cookie: string | null): void => {
  held = cookie;
};

// Read once when the app starts, as the console does: a phone that changes zone keeps one zone for
// every request of a session, rather than asking for half a screen's days in each.
const DEVICE_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

const bare = (base: string): string => base.replace(/\/+$/, '');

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

/**
 * The raw answer, for the two callers that need more than the JSON: sign-in reads `Set-Cookie`,
 * and the clip player needs the URL and the headers rather than the bytes.
 */
export async function send<P extends Route, M extends Verb<P>>(
  base: string,
  method: M,
  path: P,
  options: Options<P, M> = {},
): Promise<Response> {
  const give = new AbortController();
  // Left running once the headers arrive, so a body that stalls is cut off too; aborting a finished
  // request does nothing.
  const timer = setTimeout(() => give.abort(), LIMITS.timeoutMs);
  // A caller's signal outlives this call, so the listener is taken off again: a polled screen
  // would otherwise leave one behind on every tick.
  const relay = () => give.abort();
  options.signal?.addEventListener('abort', relay);
  const cookie = options.cookie === undefined ? held : options.cookie;
  const headers: Record<string, string> = { [TIME_ZONE_HEADER]: DEVICE_ZONE };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  try {
    return await fetch(
      endpoint(base, path, options.params as Record<string, unknown> | undefined, options.query),
      {
        method: String(method).toUpperCase(),
        credentials: 'omit',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: give.signal,
      },
    );
  } catch (reason) {
    clearTimeout(timer);
    // A refused connection and a wrong URL arrive the same way, and both mean the same thing to
    // somebody standing in a yard: the install is not answering.
    if (give.signal.aborted) throw new ApiError(0, 'The install did not answer in time.');
    throw new ApiError(0, `Cannot reach ${bare(base)}. ${String(reason)}`);
  } finally {
    options.signal?.removeEventListener('abort', relay);
  }
}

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

export async function call<P extends Route, M extends Verb<P>>(
  base: string,
  method: M,
  path: P,
  options: Options<P, M> = {},
): Promise<Answer<P, M>> {
  const answer = await send(base, method, path, options);
  if (!answer.ok) throw new ApiError(answer.status, await refusal(answer));
  if (answer.status === 204) return undefined as Answer<P, M>;
  return (await answer.json()) as Answer<P, M>;
}
