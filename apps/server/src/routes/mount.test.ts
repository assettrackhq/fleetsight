// An edition built on this server adds its routes through buildApp's `mount`, and they answer
// inside /v1 although the catch-all there is registered after every route of core's own.
import { expect, it } from 'vitest';

const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const app = buildApp(deps(), (a) => {
  a.get('/v1/extra/ping', (c) => c.json({ pong: true, signedIn: c.get('user') !== null }));
});

it('serves a mounted route under /v1', async () => {
  const res = await app.request('/v1/extra/ping');
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ pong: true, signedIn: false });
});

it('still answers an unknown /v1 path with the JSON 404', async () => {
  const res = await app.request('/v1/extra/nothing');
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: 'no such endpoint' });
});

it('keeps core routes beside the mounted ones', async () => {
  const res = await app.request('/v1/openapi.json');
  expect(res.status).toBe(200);
});
