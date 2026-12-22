// What a key's requests leave in the request log, driven through the whole app.
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { limits } from '../config/limits.js';

const { db } = await import('../db/client.js');
const { apiKey, apiRequest, session, user } = await import('../db/schema.js');
const { createApiKey, revokeApiKey } = await import('../access/apikey.js');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');
const { deps } = await import('../ports/index.js');

const app = buildApp(deps());
/// The table is read-only to the code that runs; a test narrows it for one case.
const edge = limits.edge as { calls: number; trustedProxies: number };
const PASSWORD = 'correct horse battery staple';
const OWNER = { id: 'u-owner', name: 'Olive Owner', role: 'owner' as const };
const AGENT = { 'user-agent': 'digest/1.0' };

let token = '';
let keyId = '';
let cookie = '';
/// A rate bucket and a refusal count belong to a key, so each test mints its own.
let serial = 0;

beforeEach(async () => {
  await db.delete(apiRequest);
  await db.delete(session);
  await db.delete(apiKey);
  await db.delete(user);
  serial += 1;
  await db.insert(user).values({
    ...OWNER,
    email: 'owner@example.com',
    passwordHash: await hashPassword(PASSWORD),
  });
  const made = await createApiKey({ name: `Digest ${serial}`, owner: OWNER });
  token = made.token;
  keyId = made.row.id;
  const signed = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
  });
  cookie = (signed.headers.get('set-cookie') ?? '').split(';')[0]!;
});

const post = (body: unknown, headers: Record<string, string> = {}) =>
  app.request('/v1/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...AGENT,
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const message = (method: string, params: object = {}, id = 1) => ({
  jsonrpc: '2.0',
  id,
  method,
  params,
});
const call = (name: string, args: object = {}, id = 1) =>
  message('tools/call', { name, arguments: args }, id);
const read = (uri: string) => message('resources/read', { uri });
const hello = message('initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 't', version: '1' },
});

type Entry = Record<string, unknown>;
async function page(query = ''): Promise<{ entries: Entry[]; total: number }> {
  const res = await app.request(`/v1/api-requests${query}`, { headers: { cookie } });
  expect(res.status).toBe(200);
  return (await res.json()) as { entries: Entry[]; total: number };
}
const rows = async (query = '') => (await page(query)).entries;
const said = async () => (await rows()).map((r) => [r.name, r.result, r.code]).sort();

describe('a live key', () => {
  it('leaves a row with the key, owner, result, address and agent', async () => {
    expect((await post(call('list_units'))).status).toBe(200);
    expect(await rows()).toEqual([
      expect.objectContaining({
        keyId,
        keyName: `Digest ${serial}`,
        ownerId: OWNER.id,
        ownerName: OWNER.name,
        name: 'list_units',
        result: 'ok',
        code: null,
        userAgent: 'digest/1.0',
        ip: '',
      }),
    ]);
  });

  it('keeps the address the trusted proxy appended, and drops what is not one', async () => {
    const was = edge.trustedProxies;
    edge.trustedProxies = 1;
    try {
      await post(call('list_units'), { 'x-forwarded-for': 'junk, 203.0.113.7' });
      await post(call('list_units'), { 'x-forwarded-for': '<script>' });
    } finally {
      edge.trustedProxies = was;
    }
    expect((await rows()).map((r) => r.ip).sort()).toEqual(['', '203.0.113.7']);
  });

  it('says why a call or a read was refused', async () => {
    await post(call('no_such_tool'));
    await post(call('get_unit', { unitId: 7 }));
    await post(call('get_unit', { unitId: 'nobody' }));
    await post(read('routly://unit/nobody'));
    await post(read('routly://nothing/here'));
    expect(await said()).toEqual([
      ['get_unit', 'refused', 'invalid_arguments'],
      ['get_unit', 'refused', 'not_found'],
      ['no_such_tool', 'refused', 'unknown_tool'],
      ['resource', 'refused', 'bad_request'],
      ['resource.unit', 'refused', 'not_found'],
    ]);
  });

  it('writes a row per message of a batch and none for anything but calls and reads', async () => {
    await post([call('nope', {}, 1), call('nope', {}, 2)]);
    expect(await rows()).toHaveLength(2);
    await db.delete(apiRequest);
    await post(hello);
    await post(message('tools/list'));
    await post({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'list_units' } });
    expect(await rows()).toEqual([]);
  });

  it('logs a request refused as a whole', async () => {
    const long = Array.from({ length: limits.api.batch + 1 }, (_, i) => call('list_units', {}, i));
    expect((await post(long)).status).toBe(400);
    expect((await post('x'.repeat(limits.api.body + 1))).status).toBe(413);
    expect((await post('{', {})).status).toBe(400);
    expect((await post(call('list_units'), { 'content-type': 'text/plain' })).status).toBe(415);
    const get = await app.request('/v1/mcp', {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    });
    expect(get.status).toBe(406);
    expect(await said()).toEqual([
      ['GET /v1/mcp', 'refused', 'bad_request'],
      ['POST /v1/mcp', 'refused', 'bad_request'],
      ['POST /v1/mcp', 'refused', 'bad_request'],
      ['POST /v1/mcp', 'refused', 'batch_too_large'],
      ['POST /v1/mcp', 'refused', 'body_too_large'],
    ]);
  });

  it('logs a rate limited request', async () => {
    const was = edge.calls;
    edge.calls = 1;
    try {
      await post(call('list_units'));
      expect((await post(call('list_units'))).status).toBe(429);
    } finally {
      edge.calls = was;
    }
    expect(await said()).toContainEqual(['POST /v1/mcp', 'refused', 'rate_limited']);
  });

  it('stores no key pasted into a name, even one split by an invisible character', async () => {
    await post(call(`fsk_\u200b${'a'.repeat(20)}`));
    expect((await rows())[0]!.name).toBe('fsk_…');
  });
});

describe.each(['revoked', 'expired'])('a %s key', (state) => {
  beforeEach(async () => {
    if (state === 'revoked') await revokeApiKey(keyId);
    else
      await db
        .update(apiKey)
        .set({ expiresAt: new Date(0) })
        .where(eq(apiKey.id, keyId));
  });

  it('writes nothing for a handshake or a list, which answer as they did', async () => {
    expect((await post(hello)).status).toBe(200);
    expect((await post(message('tools/list'))).status).toBe(200);
    expect(await rows()).toEqual([]);
  });

  it('writes its state for every call, read and refused request', async () => {
    await post(call('list_units'));
    await post(call('get_unit', { unitId: 7 }));
    await post(read('routly://unit/nobody'));
    await post(Array.from({ length: limits.api.batch + 1 }, (_, i) => call('list_units', {}, i)));
    const all = await rows();
    expect(all).toHaveLength(4);
    for (const row of all) {
      expect(row).toMatchObject({ keyId, ownerName: OWNER.name, result: 'refused', code: state });
    }
  });

  it('stops writing at the cap, from whatever address', async () => {
    const was = [limits.api.refusedRows, edge.trustedProxies] as const;
    limits.api.refusedRows = 2;
    edge.trustedProxies = 1;
    try {
      for (const n of [1, 2, 3, 4]) {
        await post(call('list_units'), { 'x-forwarded-for': `203.0.113.${n}` });
      }
    } finally {
      [limits.api.refusedRows, edge.trustedProxies] = was;
    }
    expect(await rows()).toHaveLength(2);
  });
});

it('spends one rate bucket for a revoked key, whatever address sends it', async () => {
  await revokeApiKey(keyId);
  const was = [edge.calls, edge.trustedProxies] as const;
  edge.calls = 1;
  edge.trustedProxies = 1;
  try {
    await post(hello, { 'x-forwarded-for': '203.0.113.1' });
    expect((await post(hello, { 'x-forwarded-for': '203.0.113.2' })).status).toBe(429);
  } finally {
    [edge.calls, edge.trustedProxies] = was;
  }
  expect(await said()).toEqual([['POST /v1/mcp', 'refused', 'rate_limited']]);
});

it('filters by key, result and time, and answers only an owner', async () => {
  await post(call('list_units'));
  await post(call('nope'));
  expect(await rows('?result=refused')).toHaveLength(1);
  expect(await rows(`?key=${keyId}`)).toHaveLength(2);
  expect(await rows('?key=other')).toEqual([]);
  expect(await rows('?to=2000-01-01')).toEqual([]);
  expect((await page('?from=2000-01-01&pageSize=1')).total).toBe(2);
  expect((await app.request('/v1/api-requests')).status).toBe(401);
  await db.update(user).set({ role: 'operator' }).where(eq(user.id, OWNER.id));
  expect((await app.request('/v1/api-requests', { headers: { cookie } })).status).toBe(403);
});
