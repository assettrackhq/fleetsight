// What the installed State holds at the edge, through the whole app: a caller over its allowance
// waits, and a signed batch is taken once.
import { createHmac } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';

const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { env } = await import('../config/env.js');
const { limits } = await import('../config/limits.js');
const app = buildApp(deps());
/// Both tables are read on every call, so a test moves a value for itself and puts it back.
const edge = limits.edge as { ingestCalls: number; trustedProxies: number };
const secrets = env as { ingestSecret: string };

const saved = { calls: edge.ingestCalls, hops: edge.trustedProxies, secret: secrets.ingestSecret };
afterEach(() => {
  edge.ingestCalls = saved.calls;
  edge.trustedProxies = saved.hops;
  secrets.ingestSecret = saved.secret;
});

const post = (headers: Record<string, string> = {}, body = '{}') =>
  app.request('/v1/ingest', { method: 'POST', headers, body });
/// The env @hono/node-server hands a request, reduced to the socket getConnInfo reads.
const from = (peer: string, headers: Record<string, string> = {}) =>
  app.request(
    '/v1/ingest',
    { method: 'POST', headers, body: '{}' },
    {
      incoming: { socket: { remoteAddress: peer } },
    },
  );

it('counts the socket peer and ignores a forwarded address nobody is trusted to write', async () => {
  edge.ingestCalls = 1;
  expect((await from('192.0.2.10', { 'x-forwarded-for': '10.0.0.1' })).status).toBeLessThan(300);
  expect((await from('192.0.2.10', { 'x-forwarded-for': '10.0.0.2' })).status).toBe(429);
  expect((await from('::ffff:192.0.2.11')).status).toBeLessThan(300);
});

it('behind one trusted proxy, counts the entry that proxy appended, not what the client wrote', async () => {
  edge.ingestCalls = 1;
  edge.trustedProxies = 1;
  const proxy = '192.0.2.1';
  expect((await from(proxy, { 'x-forwarded-for': 'forged-a, 198.51.100.7' })).status).toBeLessThan(
    300,
  );
  expect((await from(proxy, { 'x-forwarded-for': 'forged-b, 198.51.100.7' })).status).toBe(429);
  expect((await from(proxy, { 'x-forwarded-for': '198.51.100.8' })).status).toBeLessThan(300);
});

it('answers 429 with Retry-After once a caller is past its allowance', async () => {
  edge.ingestCalls = 1;
  const headers = { 'x-forwarded-for': '203.0.113.9' };
  expect((await post(headers)).status).toBeLessThan(300);
  const refused = await post(headers);
  expect(refused.status).toBe(429);
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
});

it('takes a signed batch once and refuses the same signature again', async () => {
  secrets.ingestSecret = 'edge-test-secret';
  const body = '{}';
  const ts = String(Math.floor(Date.now() / 1000));
  const mac = createHmac('sha256', secrets.ingestSecret).update(`${ts}.${body}`).digest('hex');
  const headers = { 'x-fleetsight-timestamp': ts, 'x-fleetsight-signature': `sha256=${mac}` };
  expect((await post(headers, body)).status).toBeLessThan(300);
  const again = await post(headers, body);
  expect(again.status).toBe(401);
  expect(await again.json()).toEqual({ error: 'signature already used' });
});

it('keeps no signature for a batch it could not store, so the resend goes in', async () => {
  secrets.ingestSecret = 'edge-test-secret';
  /// A NUL is valid JSON and a value Postgres will not keep in jsonb: the insert fails after the
  /// signature has been checked.
  const body = '{"positions":[{"ident":"edge-cam","note":"\\u0000"}]}';
  const ts = String(Math.floor(Date.now() / 1000));
  const mac = createHmac('sha256', secrets.ingestSecret).update(`${ts}.${body}`).digest('hex');
  const headers = { 'x-fleetsight-timestamp': ts, 'x-fleetsight-signature': `sha256=${mac}` };
  expect((await post(headers, body)).status).toBe(503);
  expect((await post(headers, body)).status).toBe(503);
});
