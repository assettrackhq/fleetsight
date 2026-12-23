// A page on another origin cannot make a signed-in browser write, whichever header the browser sends;
// a client that is not a browser, and the two routes that carry their own proof, are not asked.

import { expect, it } from 'vitest';

const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const app = buildApp(deps());

const signIn = (headers: Record<string, string>) =>
  app.request('http://fleet.example.com/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'text/plain', host: 'fleet.example.com', ...headers },
    body: JSON.stringify({ email: 'nobody@example.com', password: 'whatever it is' }),
  });

it('refuses a write another site starts, by Sec-Fetch-Site or by Origin', async () => {
  expect((await signIn({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  expect((await signIn({ 'sec-fetch-site': 'same-site' })).status).toBe(403);
  expect((await signIn({ origin: 'https://evil.example.net' })).status).toBe(403);
  expect((await signIn({ origin: 'null' })).status).toBe(403);
});

it('lets the console itself and a client that is no browser through', async () => {
  expect((await signIn({ 'sec-fetch-site': 'same-origin' })).status).toBe(401);
  expect((await signIn({ origin: 'https://fleet.example.com' })).status).toBe(401);
  expect((await signIn({})).status).toBe(401);
});

it('leaves reads, ingest and MCP to their own checks', async () => {
  const cross = { 'sec-fetch-site': 'cross-site' };
  expect((await app.request('/health', { headers: cross })).status).toBe(200);
  expect((await app.request('/v1/auth/me', { headers: cross })).status).toBe(401);
  const ingest = await app.request('/v1/ingest', { method: 'POST', headers: cross, body: '{}' });
  const mcp = await app.request('/v1/mcp', { method: 'POST', headers: cross, body: '{}' });
  /// 406 is the MCP transport asking for its Accept header: past the origin check, at its own.
  expect([ingest.status, mcp.status]).toEqual([202, 406]);
});

it('does not let a path that merely starts with an exception through', async () => {
  const cross = { 'sec-fetch-site': 'cross-site' };
  for (const path of ['/v1/ingestXYZ', '/v1/mcpXYZ']) {
    const res = await app.request(path, { method: 'POST', headers: cross, body: '{}' });
    expect(res.status, path).toBe(403);
  }
});
