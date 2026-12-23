// A request body over the install's ceiling is refused with 413 before a route can read it, whether
// it declares its length or streams it. The routes with tighter caps of their own keep those.
import { expect, it } from 'vitest';

const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { limits } = await import('../config/limits.js');

const app = buildApp(deps());
const LIMIT = limits.http.bodyBytes;
const TOO_LARGE = JSON.stringify({ padding: 'x'.repeat(LIMIT) });

const signIn = (body: string | undefined, headers: Record<string, string> = {}) =>
  app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  });

it('refuses a body over the ceiling with 413 before the route reads it', async () => {
  const res = await signIn(TOO_LARGE);
  expect(res.status).toBe(413);
  expect(await res.json()).toEqual({ error: `a request body is at most ${LIMIT} bytes` });
});

it('caps a body whatever content type it is sent as', async () => {
  const res = await signIn(TOO_LARGE, { 'content-type': 'text/plain' });
  expect(res.status).toBe(413);
});

it('caps an oversized multipart body sent to a JSON route', async () => {
  const res = await signIn(TOO_LARGE, { 'content-type': 'multipart/form-data; boundary=x' });
  expect(res.status).toBe(413);
});

it('refuses a streaming body over the ceiling with no declared length', async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(TOO_LARGE));
      controller.close();
    },
  });
  const request = new Request('http://localhost/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    duplex: 'half',
  } as RequestInit & { duplex: 'half' });
  const res = await app.fetch(request);
  expect(res.status).toBe(413);
});

it('lets a body within the ceiling reach its route', async () => {
  const res = await signIn(JSON.stringify({ email: 'nobody@example.com', password: 'not it' }));
  expect(res.status).toBe(401);
});
