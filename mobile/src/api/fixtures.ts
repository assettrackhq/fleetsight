// An opt-in transport for the unsigned evidence lane. No request leaves the process and no
// request body or header enters the journal. Unknown paths, queries and unsupported writes fail
// visibly.
import type { Answer, Route, Status, Verb } from './schema';

export const FIXTURE_ORIGIN = 'http://routly-fixture.invalid';

export interface FixtureRead {
  /** The contract's route template, kept so the contract test can narrow the real route row. */
  readonly path: string;
  /** Values filling the template's parameters to make the concrete request path. */
  readonly params?: Readonly<Record<string, string>>;
  readonly query?: readonly (readonly [string, string])[];
  readonly answer: unknown;
}
export interface FixtureWrite {
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly answer: unknown;
}

/** A contract-typed write fixture: the journal keeps its method uppercase like fetch does. */
export function wrote<
  P extends Route,
  M extends Verb<P>,
  S extends Extract<Status<P, M>, number>,
>(write: { method: M; path: P; status: S; answer: Answer<P, M, S> }): FixtureWrite {
  return {
    method: String(write.method).toUpperCase(),
    path: write.path,
    status: write.status,
    answer: write.answer,
  };
}
export interface FixtureRequest {
  readonly method: string;
  readonly path: string;
  readonly query: readonly (readonly [string, string])[];
  readonly status: number;
}
export interface FixtureResponse {
  readonly status: number;
  readonly answer: unknown;
  readonly headers?: Record<string, string>;
}
export type FixtureReply = (url: URL, init?: RequestInit) => FixtureResponse | null;
export type FixtureReport = (request: FixtureRequest) => void | Promise<void>;
export interface FixtureTransport {
  readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  readonly reply: FixtureReply;
  readonly requests: readonly FixtureRequest[];
}

/**
 * An origin check makes an accidentally retained real or remote install a hard failure. Reads are
 * always answered by the fixture list; a write needs its exact method and path listed here.
 */
export function fixtureTransport(
  reply: FixtureReply,
  report?: FixtureReport,
  writes: readonly FixtureWrite[] = [],
): FixtureTransport {
  const requests: FixtureRequest[] = [];
  const respond = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const builtIn = new Set(['/v1/auth/sign-in', '/v1/auth/sign-out', '/v1/users/join']);
    const allowed =
      method === 'GET' ||
      (method === 'POST' && builtIn.has(url.pathname)) ||
      writes.some((write) => write.method === method && write.path === url.pathname);
    const answer =
      url.origin !== FIXTURE_ORIGIN
        ? {
            status: 503,
            answer: { error: `Fixture evidence accepts only ${FIXTURE_ORIGIN}.` },
          }
        : !allowed
          ? {
              status: 405,
              answer: { error: 'The hosted fixture accepts only its explicit writes.' },
            }
          : (reply(url, { ...init, method: request.method }) ?? {
              status: 503,
              answer: { error: `No fixture for ${method}: ${url.pathname}${url.search}` },
            });
    const record = {
      method,
      path: url.pathname,
      query: [...url.searchParams.entries()].sort(),
      status: answer.status,
    };
    requests.push(record);
    await report?.(record);
    return new Response(JSON.stringify(answer.answer), {
      status: answer.status,
      headers: { 'Content-Type': 'application/json', ...answer.headers },
    });
  };
  // Direct contract validation of a reply is not itself a request: fetch owns the journal.
  return { fetch: respond, reply, requests };
}

/** The concrete request path a fixture's contract template and parameters describe. */
export function requestPath(route: FixtureRead): string {
  return route.path.replace(/\{([^}]+)\}/g, (whole, key: string) => {
    const value = route.params?.[key];
    return value === undefined ? whole : encodeURIComponent(value);
  });
}

/** Exact queries are part of fixture provenance; a path alone is not sufficient. */
export function read(url: URL, route: FixtureRead): FixtureResponse | null {
  const query = [...url.searchParams.entries()].sort();
  if (url.pathname !== requestPath(route) || url.searchParams.size !== (route.query?.length ?? 0)) {
    return null;
  }
  if (JSON.stringify(query) !== JSON.stringify([...(route.query ?? [])].sort())) return null;
  return { status: 200, answer: route.answer };
}

export function installFixtureTransport(
  create: (report?: FixtureReport) => FixtureTransport,
): FixtureTransport {
  if (
    !__DEV__ ||
    process.env.EXPO_PUBLIC_MOBILE_FIXTURE !== 'navigation' ||
    process.env.EXPO_PUBLIC_ROUTLY_URL !== FIXTURE_ORIGIN
  ) {
    throw new Error(
      'Fixture evidence requires the named development mode and its exact local origin.',
    );
  }
  const nativeFetch = globalThis.fetch.bind(globalThis);
  const fixture = create(async (request) => {
    // This is not an API connection or an upstream fallback. The pinned local evidence collector
    // accepts only the already-sanitized method, path, query and status (no original init).
    await nativeFetch('http://127.0.0.1:8090/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    }).catch(() => {
      /* The final missing-request check fails the evidence run. */
    });
  });
  globalThis.fetch = fixture.fetch;
  // Host evidence receives method, accepted query and status only: no headers, body or credentials.
  Object.defineProperty(globalThis, '__routlyFixture', {
    configurable: true,
    value: { requests: () => fixture.requests.map((request) => ({ ...request })) },
  });
  return fixture;
}

declare global {
  var __routlyFixture: { requests: () => FixtureTransport['requests'] } | undefined;
}
