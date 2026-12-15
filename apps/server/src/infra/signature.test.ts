// Pins the gateway HMAC check, what it accepts and why it refuses the rest, and the Standard Webhooks
// signature against the specification's own example.
// Every call passes `now` explicitly so no test reads the clock.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { newWebhookSecret, sign as signed, signWebhook, verify } from './signature.js';

const NOW = 1_700_000_000_000;
const NOW_S = NOW / 1000;

const sign = (secret: string, ts: string, body: Buffer) =>
  `sha256=${createHmac('sha256', secret).update(ts).update('.').update(body).digest('hex')}`;

const SECRET = 'gateway-secret';
const TS = String(NOW_S);
const BODY = Buffer.from('{"batch":1}');
const SIG = sign(SECRET, TS, BODY);

describe('verify', () => {
  it('refuses every batch when no secret is configured', () => {
    expect(verify('', undefined, undefined, BODY, NOW)).toEqual({
      ok: false,
      why: 'no ingest secret set',
    });
  });

  it('refuses a request with no timestamp', () => {
    expect(verify(SECRET, undefined, SIG, BODY, NOW)).toEqual({ ok: false, why: 'unsigned' });
  });

  it('refuses a request with no signature header', () => {
    expect(verify(SECRET, TS, undefined, BODY, NOW)).toEqual({ ok: false, why: 'unsigned' });
  });

  it('refuses a timestamp that is not a number', () => {
    expect(verify(SECRET, 'not-a-number', SIG, BODY, NOW)).toEqual({
      ok: false,
      why: 'timestamp is not a number',
    });
  });

  it('refuses a timestamp 301 seconds in the past', () => {
    const stale = String(NOW_S - 301);
    expect(verify(SECRET, stale, sign(SECRET, stale, BODY), BODY, NOW)).toEqual({
      ok: false,
      why: 'timestamp too far from ours',
    });
  });

  it('refuses a timestamp 301 seconds in the future', () => {
    const ahead = String(NOW_S + 301);
    expect(verify(SECRET, ahead, sign(SECRET, ahead, BODY), BODY, NOW)).toEqual({
      ok: false,
      why: 'timestamp too far from ours',
    });
  });

  it('accepts a timestamp exactly 300 seconds old', () => {
    const edge = String(NOW_S - 300);
    expect(verify(SECRET, edge, sign(SECRET, edge, BODY), BODY, NOW)).toEqual({ ok: true });
  });

  it('accepts a body signed with the shared secret', () => {
    expect(verify(SECRET, TS, SIG, BODY, NOW)).toEqual({ ok: true });
  });

  it('refuses a signature that was made over a different body', () => {
    expect(verify(SECRET, TS, SIG, Buffer.from('{"batch":2}'), NOW)).toEqual({
      ok: false,
      why: 'signature',
    });
  });

  it('refuses a signature made with another secret', () => {
    const foreign = sign('some-other-secret', TS, BODY);
    expect(verify(SECRET, TS, foreign, BODY, NOW)).toEqual({ ok: false, why: 'signature' });
  });

  it('refuses a signature of the wrong length without throwing', () => {
    expect(verify(SECRET, TS, 'sha256=deadbeef', BODY, NOW)).toEqual({
      ok: false,
      why: 'signature',
    });
  });
});

describe('sign', () => {
  it('signs what verify accepts', () => {
    const ts = '1765800000';
    const body = '{"version":1}';
    expect(signed('s3cret', ts, body)).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(
      verify('s3cret', ts, signed('s3cret', ts, body), Buffer.from(body), 1765800000_000),
    ).toEqual({
      ok: true,
    });
  });
});

describe('signWebhook', () => {
  it('matches the example the Standard Webhooks reference libraries test against', () => {
    expect(
      signWebhook(
        'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
        'msg_p5jXN8AQM9LWM0D4loKWxJek',
        '1614265330',
        '{"test": 2432232314}',
      ),
    ).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
  });

  it('makes a fresh 32-byte secret each time', () => {
    const one = newWebhookSecret();
    expect(Buffer.from(one.slice('whsec_'.length), 'base64')).toHaveLength(32);
    expect(newWebhookSecret()).not.toBe(one);
  });
});
