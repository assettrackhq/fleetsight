// Every call the client can make has to be a row of the contract's table, with the verb and the
// path template the row names and, when it sends a query or a body, a row that takes one.
import { ROUTES, type Route } from '@fleetsight-core/contract';
import { describe, expect, it } from 'vitest';
import { createClient, type EventQuery, type FleetSightClient } from './index.js';

type Sent = { method: string; path: string; query: string[]; body: boolean };

function recorder() {
  const sent: Sent[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    const at = new URL(url);
    sent.push({
      method: (init?.method ?? 'GET').toLowerCase(),
      path: at.pathname,
      query: [...at.searchParams.keys()],
      body: init?.body !== undefined,
    });
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  return { sent, client: createClient({ baseUrl: 'https://install.example', fetch }) };
}

/// Every filter the client knows, so a name the table does not take shows up.
const EVERY_FILTER: Required<EventQuery> = {
  review: 'new',
  assignee: 'a',
  type: 't',
  unit: 'u',
  severity: 1,
  q: 'q',
  from: '2026-01-01',
  to: '2026-01-02',
  page: 1,
  pageSize: 1,
};

/// A method that fetches is called once here; a refused answer is no matter, only the request is.
const CALLS: Record<keyof FleetSightClient, ((c: FleetSightClient) => unknown) | null> = {
  signIn: (c) => c.signIn({ email: 'a@b.c', password: 'x', code: '1' }),
  signOut: (c) => c.signOut(),
  me: (c) => c.me(),
  events: (c) => c.events(EVERY_FILTER),
  eventCounts: (c) => c.eventCounts(EVERY_FILTER),
  event: (c) => c.event('ID'),
  comments: (c) => c.comments('ID'),
  review: (c) => c.review('ID', { status: 'done' }),
  comment: (c) => c.comment('ID', 'hi'),
  /// Hands out an address and fetches nothing: see the next test.
  mediaFileUrl: null,
};

/// A literal route beats a parametric one, as the server's router would have it: the row with the
/// fewest `{params}` among those the path fits.
const params = (route: Route) => route.path.split('{').length - 1;

function rowFor(method: string, path: string): Route | undefined {
  return ROUTES.filter(
    (r) =>
      r.method === method && new RegExp(`^${r.path.replace(/\{[^}]+\}/g, '[^/]+')}$`).test(path),
  ).sort((a, b) => params(a) - params(b))[0];
}

describe('the client against the route table', () => {
  for (const [name, call] of Object.entries(CALLS)) {
    if (!call) continue;
    it(`${name} calls a route the contract lists, with the verb and the inputs it takes`, async () => {
      const { sent, client } = recorder();
      await Promise.resolve(call(client)).catch(() => undefined);
      expect(sent).toHaveLength(1);
      const [one] = sent as [Sent];
      const row = rowFor(one.method, one.path);
      expect(row, `${one.method.toUpperCase()} ${one.path} is not in ROUTES`).toBeDefined();
      if (one.body) expect(row?.body, `${row?.path} takes no body`).toBeDefined();
      const known = Object.keys(row?.query?.shape ?? {});
      for (const key of one.query) expect(known, `${row?.path} has no query ${key}`).toContain(key);
    });
  }

  it('addresses a file at a route the contract lists', () => {
    const { client } = recorder();
    const at = new URL(client.mediaFileUrl('ID'));
    expect(rowFor('get', at.pathname)?.path).toBe('/v1/media/{id}/file');
  });
});
