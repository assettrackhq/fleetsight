// Talking to the gateway: a gateway that never answers is a gateway that could not be reached,
// and how its refusals read by the time a caller sees them.

import { createServer, type Server } from 'node:http';
import { afterAll, expect, it } from 'vitest';

// Answers its liveness check to the token, as the real gateway does; anything else is accepted
// and never answered.
const silent: Server = createServer((req, res) => {
  if (req.url !== '/healthz') return;
  res.writeHead(req.headers.authorization === 'Bearer gateway-token' ? 200 : 401).end();
});
await new Promise<void>((ready) => silent.listen(0, '127.0.0.1', ready));
const port = (silent.address() as { port: number }).port;

process.env.FS_GATEWAY_URL = `http://127.0.0.1:${port}`;
process.env.FS_GATEWAY_DEADLINE_SECONDS = '0.1';
process.env.FS_GATEWAY_TOKEN = 'gateway-token';

const { askGateway, gatewayRefusal, gatewayState } = await import('./gateway.js');

afterAll(() => silent.close());

const said = (body: string, status = 502) => gatewayRefusal(new Response(body, { status }));

it('reads the sentence out of the gateway JSON', async () => {
  expect(await said('{"error":"camera is not connected","ident":"1"}')).toEqual({
    error: 'camera is not connected',
    fault: 'offline',
  });
});

it('says a timed-out order in words a person reads', async () => {
  expect(await said('{"error":"context deadline exceeded","ident":"1"}')).toEqual({
    error: 'the camera is not answering',
    fault: 'quiet',
  });
});

it('gives up on a gateway that never answers, inside its deadline', async () => {
  const started = Date.now();
  await expect(askGateway('2080229926', '/live', { channel: 1 })).resolves.toBeNull();
  expect(Date.now() - started).toBeLessThan(1000);
});

it('reads a camera that has not dialled in as away, whatever the words', async () => {
  expect((await said('offline', 409)).fault).toBe('offline');
  expect((await said('{"error":"device not connected"}')).fault).toBe('offline');
  expect((await said('{"error":"jt808: terminal did not answer"}')).fault).toBeUndefined();
});

it('reads a gateway that answers its liveness check to the token as up', async () => {
  expect(await gatewayState()).toBe('up');
});
