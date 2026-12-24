// Where a key may be used from: what the two routes accept, and what the endpoint then refuses.
// Driven through the whole app, so the order of the checks before a call is the real one.
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { limits } from '../config/limits.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { apiKey, apiRequest, audit, session, user } = await import('../db/schema.js');
const { createApiKey, revokeApiKey } = await import('../access/apikey.js');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');
const { deps } = await import('../ports/index.js');
const { openCountries } = await import('../infra/geoip.js');
const { countryFile } = await import('../infra/geoip.fixture.js');

const app = buildApp(deps());
/// The table is read-only to the code that runs; a test narrows it for one case.
const edge = limits.edge as { calls: number; trustedProxies: number };
const was = { ...edge };
const PASSWORD = 'correct horse battery staple';
const passwordHash = await hashPassword(PASSWORD);
const ANN = { id: 'ann', name: 'Ann', role: 'owner' as const };
const BEN = { id: 'ben', name: 'Ben', role: 'operator' as const };

let ann = '';
let ben = '';
/// Ben owns this key; Ann manages everybody's.
let token = '';
let keyId = '';

async function signIn(who: typeof ANN | typeof BEN) {
  const email = `${who.id}@example.com`;
  await db.insert(user).values({ ...who, email, passwordHash });
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  return (res.headers.get('set-cookie') ?? '').split(';')[0] as string;
}

beforeEach(async () => {
  for (const table of [apiRequest, audit, session, apiKey, user]) await db.delete(table);
  ann = await signIn(ANN);
  ben = await signIn(BEN);
  const made = await createApiKey({ name: 'Digest', owner: BEN });
  token = made.token;
  keyId = made.row.id;
  edge.trustedProxies = 1;
  await openCountries(
    countryFile('DBIP-Country-Lite', { '203.0.113.7': 'NL', '2001:db8:0:0:0:0:0:1': 'BY' }),
  );
});
afterEach(async () => {
  Object.assign(edge, was);
  await openCountries('');
});

const OWN = '/v1/auth/keys';
const ALL = '/v1/keys';
const patch = (cookie: string, body: unknown, path = OWN, id = keyId) =>
  app.request(`${path}/${id}`, {
    method: 'PATCH',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
/// Sets a restriction as its owner, and fails the test when it is refused.
async function limit(ranges: string[], countries: string[] = []) {
  const res = await patch(ben, { ranges, countries });
  expect(res.status).toBe(200);
  return (await res.json()) as { ranges: string[]; countries: string[] };
}

const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_units' } };
const send = (forwarded: string | null, body: unknown = call, method = 'POST') =>
  app.request('/v1/mcp', {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(forwarded === null ? {} : { 'x-forwarded-for': forwarded }),
    },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
const statusFrom = async (forwarded: string | null) => (await send(forwarded)).status;
const codes = async () => (await db.select().from(apiRequest)).map((row) => [row.name, row.code]);

describe('a key limited to IP ranges', () => {
  it('works from inside them and is refused outside, for both families', async () => {
    await limit(['203.0.113.0/24', '198.51.100.4', '2001:db8::/32']);
    for (const ip of ['203.0.113.7', '198.51.100.4', '2001:db8:5::1', '::ffff:203.0.113.9']) {
      expect(await statusFrom(ip), ip).toBe(200);
    }
    for (const ip of ['203.0.114.7', '198.51.100.5', '2001:db9::1']) {
      expect(await statusFrom(ip), ip).toBe(403);
    }
  });

  it('keeps one family out of a range that covers the whole of the other', async () => {
    await limit(['::/0']);
    expect(await statusFrom('2001:db8::1')).toBe(200);
    expect(await statusFrom('203.0.113.7')).toBe(403);
    await limit(['0.0.0.0/0']);
    expect(await statusFrom('203.0.113.7')).toBe(200);
    expect(await statusFrom('2001:db8::1')).toBe(403);
  });

  it('goes by the address the trusted proxy wrote, not the one the client did', async () => {
    await limit(['203.0.113.7']);
    expect(await statusFrom('203.0.113.7, 198.51.100.1')).toBe(403);
    expect(await statusFrom('198.51.100.1, 203.0.113.7')).toBe(200);
    edge.trustedProxies = 0;
    expect(await statusFrom('203.0.113.7')).toBe(403);
  });

  it('is refused with no address that can be read', async () => {
    await limit(['0.0.0.0/0', '::/0']);
    expect(await statusFrom(null)).toBe(403);
    expect(await statusFrom('junk')).toBe(403);
  });

  it('is refused on every method, before the body is read, and each refusal is logged', async () => {
    await limit(['203.0.113.7']);
    const long = Array.from({ length: limits.api.batch + 1 }, () => call);
    for (const [body, method] of [
      [long, 'POST'],
      [{ ...call, method: 'initialize' }, 'POST'],
      [null, 'GET'],
      [null, 'DELETE'],
    ] as const) {
      const res = await send('198.51.100.1', body, method);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'this API key does not work from this address' });
    }
    expect((await codes()).sort()).toEqual([
      ['DELETE /v1/mcp', 'address_not_allowed'],
      ['GET /v1/mcp', 'address_not_allowed'],
      ['POST /v1/mcp', 'address_not_allowed'],
      ['POST /v1/mcp', 'address_not_allowed'],
    ]);
  });
});

describe('a key limited to countries', () => {
  it('works from them, and is refused elsewhere and where the country is unknown', async () => {
    await limit([], ['NL']);
    expect(await statusFrom('203.0.113.7')).toBe(200);
    expect(await statusFrom('2001:db8::1')).toBe(403);
    expect(await statusFrom('198.51.100.1')).toBe(403);
    expect(await statusFrom(null)).toBe(403);
    await openCountries('');
    expect(await statusFrom('203.0.113.7')).toBe(403);
    expect((await codes()).filter(([, code]) => code === 'country_not_allowed')).toHaveLength(4);
  });

  it('has to pass both lists, and names the address when neither fits', async () => {
    await limit(['203.0.113.0/24', '2001:db8::1'], ['NL']);
    expect(await statusFrom('203.0.113.7')).toBe(200);
    await db.delete(apiRequest);
    expect(await statusFrom('2001:db8::1')).toBe(403);
    expect(await statusFrom('198.51.100.1')).toBe(403);
    expect((await codes()).map(([, code]) => code).sort()).toEqual([
      'address_not_allowed',
      'country_not_allowed',
    ]);
  });
});

describe('what comes before a restriction', () => {
  it('is the key being expired or revoked', async () => {
    await limit(['203.0.113.7']);
    await db
      .update(apiKey)
      .set({ expiresAt: new Date(0) })
      .where(eq(apiKey.id, keyId));
    expect(await statusFrom('198.51.100.1')).toBe(200);
    expect(await codes()).toEqual([['list_units', 'expired']]);
    await db.delete(apiRequest);
    await revokeApiKey(keyId);
    expect(await statusFrom('198.51.100.1')).toBe(200);
    expect(await codes()).toEqual([['list_units', 'revoked']]);
  });

  it('is the rate limit', async () => {
    await limit(['203.0.113.7']);
    edge.calls = 1;
    expect(await statusFrom('198.51.100.1')).toBe(403);
    expect(await statusFrom('198.51.100.1')).toBe(429);
    expect((await codes()).map(([, code]) => code).sort()).toEqual([
      'address_not_allowed',
      'rate_limited',
    ]);
  });
});

it('stops writing refusals at the cap, and goes on refusing', async () => {
  await limit(['203.0.113.7']);
  const rows = limits.api.refusedRows;
  limits.api.refusedRows = 2;
  try {
    for (let i = 0; i < 4; i += 1) expect(await statusFrom('198.51.100.1')).toBe(403);
  } finally {
    limits.api.refusedRows = rows;
  }
  expect(await codes()).toHaveLength(2);
});

describe('the lists as they are saved', () => {
  it('are trimmed, put in one spelling and kept once', async () => {
    expect(
      await limit(
        [' 203.0.113.7 ', '203.0.113.7/32', '2001:DB8:0::1', '2001:db8::1/128', '10.0.0.0/08'],
        ['nl', ' NL ', 'BY'],
      ),
    ).toMatchObject({
      ranges: ['203.0.113.7', '2001:db8::1', '10.0.0.0/8'],
      countries: ['NL', 'BY'],
    });
    expect(await limit([])).toMatchObject({ ranges: [], countries: [] });
    expect(await statusFrom('198.51.100.1')).toBe(200);
  });

  it.each([
    ['10.0.0.0/33'],
    ['2001:db8::/129'],
    ['10.0.0.0/'],
    ['10.0.0.0/8/8'],
    ['10.0.0.0/-1'],
    ['10.0.0'],
    ['fe80::1%eth0'],
    ['::ffff:203.0.113.0/120'],
    ['example.com'],
    [''],
  ])('refuse the range "%s"', async (range) => {
    const res = await patch(ben, { ranges: ['203.0.113.7', range], countries: [] });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: `not an IP address or range: "${range}"` });
  });

  it('refuse a code no country has, a body of another shape and too many entries', async () => {
    for (const code of ['ZZ', 'UK', 'NLD', '']) {
      expect((await patch(ben, { ranges: [], countries: [code] })).status, code).toBe(400);
    }
    for (const body of [
      null,
      {},
      { ranges: [] },
      { ranges: 'x', countries: [] },
      { ranges: [1], countries: [] },
    ]) {
      expect((await patch(ben, body)).status).toBe(400);
    }
    const same = (count: number, entry: string) => Array.from({ length: count }, () => entry);
    const { keyRanges, keyCountries } = limits.api;
    expect(
      (await patch(ben, { ranges: same(keyRanges + 1, '10.0.0.1'), countries: [] })).status,
    ).toBe(400);
    expect((await patch(ben, { ranges: [], countries: same(keyCountries + 1, 'NL') })).status).toBe(
      400,
    );
    expect((await limit(same(keyRanges, '10.0.0.1'), same(keyCountries, 'NL'))).ranges).toEqual([
      '10.0.0.1',
    ]);
  });

  it('refuse a country with no database to tell one by', async () => {
    await openCountries('');
    expect((await patch(ben, { ranges: [], countries: ['NL'] })).status).toBe(400);
    expect((await patch(ben, { ranges: ['203.0.113.7'], countries: [] })).status).toBe(200);
  });
});

describe('who may restrict a key', () => {
  const NONE = { ranges: [], countries: [] };

  it("is its owner on their own keys, and whoever manages keys on anyone's", async () => {
    expect((await patch(ann, NONE)).status).toBe(404);
    expect((await patch(ben, NONE, ALL)).status).toBe(403);
    expect((await patch('', NONE)).status).toBe(401);
    expect((await patch('', NONE, ALL)).status).toBe(401);
    expect((await patch(ann, { ranges: ['203.0.113.7'], countries: ['NL'] }, ALL)).status).toBe(
      200,
    );

    const list = async (cookie: string, path: string) =>
      (await (await app.request(path, { headers: { cookie } })).json()) as {
        keys: { id: string }[];
        countryAttribution: boolean;
      };
    for (const [cookie, path] of [
      [ben, OWN],
      [ann, ALL],
    ] as const) {
      expect(await list(cookie, path)).toMatchObject({
        keys: [{ id: keyId, ranges: ['203.0.113.7'], countries: ['NL'] }],
        countryAttribution: true,
      });
    }
    const rows = await db.select().from(audit).where(eq(audit.action, 'keys.restrict'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: ANN.id,
      target: keyId,
      detail: { owner: BEN.id, ranges: ['203.0.113.7'], countries: ['NL'], before: NONE },
    });
  });

  it.each(['revoked', 'expired', 'ownerless', 'missing'])(
    'is nobody on a %s key',
    async (state) => {
      if (state === 'revoked') await revokeApiKey(keyId);
      if (state === 'expired') await db.update(apiKey).set({ expiresAt: new Date(0) });
      if (state === 'ownerless') await db.update(apiKey).set({ ownerUserId: null });
      const id = state === 'missing' ? 'nothing' : keyId;
      expect((await patch(ben, NONE, OWN, id)).status).toBe(404);
      expect((await patch(ann, NONE, ALL, id)).status).toBe(404);
    },
  );

  it('is not a session opened for someone else', async () => {
    const [person] = await db.select().from(user).where(eq(user.id, ANN.id));
    if (!person) throw new Error('no user');
    const mine = await createApiKey({ name: 'Own', owner: ANN });
    const edition = new Hono<Vars>()
      .use('/v1/*', async (c, next) => {
        c.set('session', { user: person, org: person.orgId });
        c.set('actingFor', { name: 'Support', until: new Date().toISOString(), readOnly: false });
        await next();
      })
      .route('/', buildApp(deps()));
    for (const path of [OWN, ALL]) {
      const res = await edition.request(`${path}/${mine.row.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(NONE),
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'a support session cannot change API keys' });
    }
  });
});
