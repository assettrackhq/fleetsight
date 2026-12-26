// Bundled by scripts/mobile-fixtures.mjs from the app's generated wire types and explicit reads.
const source = process.env.MOBILE_FIXTURE_MODULE;
if (!source) throw new Error('Run this test through scripts/mobile-navigation-test.mjs.');
interface ReadFixture {
  path: string;
  params?: Readonly<Record<string, string>>;
  query?: readonly (readonly [string, string])[];
}
interface WriteFixture {
  method: string;
  path: string;
  status: number;
  answer: unknown;
}
interface Journal {
  method: string;
  path: string;
  query: readonly (readonly [string, string])[];
  status: number;
}
// The process boundary is typed here without duplicating any OpenAPI answer declaration.
interface FixtureModule {
  navigationReads: readonly ReadFixture[];
  navigationWrites: readonly WriteFixture[];
  screenReads: readonly ReadFixture[];
  screenWrites: readonly WriteFixture[];
  createFixtureTransport(): {
    fetch(
      input: URL,
      init?: { method?: string; body?: string; headers?: Record<string, string> },
    ): Promise<{
      status: number;
      headers: Headers;
      json(): Promise<unknown>;
    }>;
    requests: readonly Journal[];
  };
  FIXTURE_ORIGIN: string;
}
const {
  navigationReads,
  navigationWrites,
  screenReads,
  screenWrites,
  createFixtureTransport,
  FIXTURE_ORIGIN,
}: FixtureModule = await import(source);
const reads = [...navigationReads, ...screenReads];

import { describe, expect, test } from 'vitest';
import { ROUTES } from './index.js';

const blank = () => createFixtureTransport();
const concrete = (read: ReadFixture) =>
  read.path.replace(/\{([^}]+)\}/g, (whole, key: string) => {
    const value = read.params?.[key];
    return value === undefined ? whole : encodeURIComponent(value);
  });
const address = (read: ReadFixture) => {
  const url = new URL(concrete(read), FIXTURE_ORIGIN);
  for (const [name, value] of read.query ?? []) url.searchParams.set(name, value);
  return url;
};
const contract = (method: string, path: string, status: number, answer: unknown) => {
  const route = ROUTES.find((row) => row.method === method && row.path === path);
  if (!route) throw new Error(`Fixture read is not a concrete route: ${method} ${path}`);
  const schema = route.answers[status];
  if (!schema) throw new Error(`Missing contract status ${status}: ${path}`);
  expect(schema.parse(answer), `${method} ${path}`).toEqual(answer);
};

describe('the typed offline navigation fixture', () => {
  test('cold launch proves sign-in before every explicit read has a schema-checked answer', async () => {
    const fixture = blank();
    const cold = await fixture.fetch(new URL('/v1/auth/me', FIXTURE_ORIGIN));
    expect(cold.status).toBe(401);
    contract('get', '/v1/auth/me', 401, await cold.json());
    const answer = await fixture.fetch(new URL('/v1/auth/sign-in', FIXTURE_ORIGIN), {
      method: 'POST',
      body: JSON.stringify({ email: 'evidence@fixture.invalid', password: 'fixture-password' }),
    });
    expect(answer.status).toBe(200);
    expect(answer.headers.get('Set-Cookie')).toContain('fs_session=');
    contract('post', '/v1/auth/sign-in', 200, await answer.json());
    const headers = { Cookie: 'fs_session=fixture-session' };
    for (const read of reads) {
      const reply = await fixture.fetch(address(read), { headers });
      expect(reply.status).toBe(200);
      contract('get', read.path, 200, await reply.json());
    }
    expect(
      fixture.requests.slice(2).map(({ method, path, query, status }) => ({
        method,
        path,
        query,
        status,
      })),
    ).toEqual(
      reads.map((read) => ({
        method: 'GET',
        path: address(read).pathname,
        query: [...(read.query ?? [])].map(([key, value]) => [key, value]).sort(),
        status: 200,
      })),
    );
  });

  test('screen-only read templates never join the hosted navigation expected list', () => {
    // mobile-fixtures.mjs writes navigationReads into expected.json. A screen-only read there
    // would be required of a hosted flow that never opens More -> Zones or a zone detail.
    expect(screenReads.length).toBeGreaterThan(0);
    for (const read of screenReads) {
      expect(navigationReads.some((hosted) => hosted.path === read.path)).toBe(false);
    }
  });

  test('every listed fixture write has a contract answer and the transport returns it', async () => {
    const fixture = blank();
    expect(screenWrites.length).toBeGreaterThan(0);
    for (const write of [...screenWrites, ...navigationWrites]) {
      contract(write.method.toLowerCase(), write.path, write.status, write.answer);
      const reply = await fixture.fetch(new URL(write.path, FIXTURE_ORIGIN), {
        method: write.method,
        headers: { Cookie: 'fs_session=fixture-session' },
      });
      expect(reply.status, `${write.method} ${write.path}`).toBe(write.status);
      expect(await reply.json()).toEqual(write.answer);
    }
    const unsupported = await fixture.fetch(new URL('/v1/auth/timezone', FIXTURE_ORIGIN), {
      method: 'PUT',
    });
    expect(unsupported.status).toBe(405);
  });

  test('screen-only writes never join the hosted navigation expected journal', () => {
    expect(navigationWrites.length).toBeGreaterThan(0);
    expect(screenWrites.length).toBeGreaterThan(0);
    for (const write of screenWrites) {
      expect(
        navigationWrites.some(
          (hosted) => hosted.method === write.method && hosted.path === write.path,
        ),
      ).toBe(false);
    }
  });

  test('fixture sign-in succeeds only for the named evidence values and records no secrets', async () => {
    const fixture = blank();
    expect((await fixture.fetch(new URL('/v1/auth/me', FIXTURE_ORIGIN))).status).toBe(401);
    const answer = await fixture.fetch(new URL('/v1/auth/sign-in', FIXTURE_ORIGIN), {
      method: 'POST',
      body: JSON.stringify({ email: 'evidence@fixture.invalid', password: 'fixture-password' }),
    });
    expect(answer.status).toBe(200);
    expect(answer.headers.get('Set-Cookie')).toContain('fs_session=');
    contract('post', '/v1/auth/sign-in', 200, await answer.json());
    const refused = await fixture.fetch(new URL('/v1/auth/sign-in', FIXTURE_ORIGIN), {
      method: 'POST',
      body: JSON.stringify({ email: 'wrong', password: 'wrong' }),
    });
    expect(refused.status).toBe(401);
    const restored = await fixture.fetch(new URL('/v1/auth/me', FIXTURE_ORIGIN), {
      headers: { Cookie: 'fs_session=fixture-session' },
    });
    expect(restored.status).toBe(200);
    contract('get', '/v1/auth/me', 200, await restored.json());
    expect(fixture.requests).toHaveLength(4);
    expect(JSON.stringify(fixture.requests)).not.toMatch(
      /password|fs_session|fixture-session|@fixture\.invalid/,
    );
    const unknown = await fixture.fetch(new URL('/v1/auth/sign-in', FIXTURE_ORIGIN), {
      method: 'POST',
      body: '{broken',
    });
    expect(unknown.status).toBe(401);
  });

  test('missing reads, unexpected queries, other origins and writes cannot look successful', async () => {
    const fixture = blank();
    const missing = await fixture.fetch(new URL('/v1/vehicles/missing', FIXTURE_ORIGIN));
    expect(missing.status).toBe(503);
    const query = await fixture.fetch(new URL('/v1/vehicles?pageSize=100', FIXTURE_ORIGIN));
    expect(query.status).toBe(400);
    const write = await fixture.fetch(
      address(navigationReads.find((row) => row.path === '/v1/events')!),
      { method: 'POST' },
    );
    expect(write.status).toBe(405);
    const other = await fixture.fetch(new URL('https://example.test/v1/vehicles'));
    expect(other.status).toBe(503);
    expect(fixture.requests).toHaveLength(4);
    expect(fixture.requests.every((row) => row.path && row.status >= 400)).toBe(true);
    expect(fixture.requests).toEqual(
      fixture.requests.map((row) => ({
        ...row,
        query: [...row.query].sort(),
      })),
    );
  });
});
