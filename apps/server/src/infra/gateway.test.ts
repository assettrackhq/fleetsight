// Talking to the gateway: a gateway that never answers is a gateway that could not be reached,
// and how its refusals read by the time a caller sees them.

import { readFileSync } from 'node:fs';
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

const { GATEWAY_CODES, askGateway, commandOutcome, gatewayRefusal, gatewayState } = await import(
  './gateway.js'
);

afterAll(() => silent.close());

const said = (body: string, status = 502) => gatewayRefusal(new Response(body, { status }));

it('reads the sentence and the code out of the gateway JSON', async () => {
  expect(
    await said('{"error":"camera is not connected","code":"not_connected","ident":"1"}', 409),
  ).toEqual({ error: 'camera is not connected', code: 'not_connected', fault: 'offline' });
});

it('says a timed-out order in words a person reads', async () => {
  expect(await said('{"error":"context deadline exceeded","code":"no_answer"}', 504)).toEqual({
    error: 'the camera is not answering',
    code: 'no_answer',
    fault: 'quiet',
  });
});

it('holds the same list of codes the gateway answers with', () => {
  const fixture = new URL(
    '../../../../gateway/internal/api/testdata/error-codes.json',
    import.meta.url,
  );
  expect([...GATEWAY_CODES]).toEqual(JSON.parse(readFileSync(fixture, 'utf8')));
});

it('gives up on a gateway that never answers, inside its deadline', async () => {
  const started = Date.now();
  await expect(askGateway('2080229926', '/live', { channel: 1 })).resolves.toBeNull();
  expect(Date.now() - started).toBeLessThan(1000);
});

it('reads the fault from the code alone, never from the words or the status', async () => {
  expect((await said('offline', 409)).fault).toBeUndefined();
  expect((await said('{"error":"device not connected"}')).fault).toBeUndefined();
  expect((await said('{"error":"a pull is playing","code":"busy"}', 409)).fault).toBeUndefined();
  expect((await said('{"error":"x","code":"made_up"}')).code).toBeUndefined();
});

it('reads a gateway that answers its liveness check to the token as up', async () => {
  expect(await gatewayState()).toBe('up');
});

it.each([
  ['{"text":"","rttMs":80}', 'answered'],
  ['{"rttMs":80,"terminalResponse":"answered"}', 'answered'],
  ['{}', 'refused'],
  ['null', 'refused'],
  ['<html>Sign in</html>', 'refused'],
])('reads a 200 saying %s as %s', async (body, kind) => {
  expect((await commandOutcome(new Response(body))).kind).toBe(kind);
});

it.each([
  [409, 'not_connected', 'offline'],
  [409, 'refused', 'refused'],
  [400, 'invalid', 'refused'],
  [503, 'unavailable', 'refused'],
  [504, 'no_answer', 'retry'],
  [409, 'busy', 'retry'],
  [404, undefined, 'refused'],
  [502, undefined, 'retry'],
  [429, undefined, 'retry'],
  [408, undefined, 'retry'],
])('reads a command answered %i %s as %s', async (status, code, kind) => {
  const body = JSON.stringify(code ? { error: 'no', code } : { error: 'no' });
  expect((await commandOutcome(new Response(body, { status }))).kind).toBe(kind);
});
