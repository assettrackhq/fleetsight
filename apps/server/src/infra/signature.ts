// The HMAC the gateway puts on every batch, which must match gateway/internal/sink/transport.go,
// and the Standard Webhooks signature on every alert webhook.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { SECOND_MS } from '../config/time.js';
import { state } from '../ports/index.js';

export const MAX_SKEW_S = 300;

/**
 * True the first time this signature is seen, false for a replay of the same signed bytes. The
 * skew window is five minutes wide, so a batch captured on the wire is otherwise worth sending
 * again until it closes.
 */
export function firstTime(signature: string): Promise<boolean> {
  /// Kept only while its timestamp would still pass the skew check either side of ours.
  return state().add(`sig:${signature}`, true, MAX_SKEW_S * 2 * SECOND_MS);
}

/** Lets the signature be used again, for a batch the install failed to keep. */
export async function forget(signature: string): Promise<void> {
  await state().delete(`sig:${signature}`);
}

/** `sha256=<hex>` over "<timestamp>.<body>": what verify() expects of a gateway batch. */
export function sign(secret: string, timestamp: string, body: string | Buffer): string {
  const mac = createHmac('sha256', secret);
  mac.update(timestamp);
  mac.update('.');
  mac.update(body);
  return `sha256=${mac.digest('hex')}`;
}

export function verify(
  secret: string,
  timestamp: string | undefined,
  signature: string | undefined,
  body: Buffer,
  now = Date.now(),
): { ok: true } | { ok: false; why: string } {
  // Fail closed: an install that has no secret cannot tell the gateway from anyone else, and the
  // caller says so in so many words when it wants unsigned batches anyway.
  if (!secret) return { ok: false, why: 'no ingest secret set' };
  if (!timestamp || !signature) return { ok: false, why: 'unsigned' };

  const sent = Number(timestamp);
  if (!Number.isFinite(sent)) return { ok: false, why: 'timestamp is not a number' };
  if (Math.abs(now / SECOND_MS - sent) > MAX_SKEW_S)
    return { ok: false, why: 'timestamp too far from ours' };

  const want = Buffer.from(sign(secret, timestamp, body));
  const got = Buffer.from(signature);
  // Length has to match before timingSafeEqual, and comparing lengths is not a leak: the
  // length of a signature is fixed and public.
  if (want.length !== got.length || !timingSafeEqual(want, got))
    return { ok: false, why: 'signature' };
  return { ok: true };
}

const WEBHOOK_PREFIX = 'whsec_';

/** A webhook signing secret in the Standard Webhooks form: `whsec_` and 32 random bytes in base64. */
export const newWebhookSecret = (): string =>
  `${WEBHOOK_PREFIX}${randomBytes(32).toString('base64')}`;

/**
 * Standard Webhooks v1: `v1,` and the base64 HMAC-SHA256 over "<id>.<timestamp>.<body>", keyed by
 * the bytes the secret's base64 decodes to, not by its text.
 */
export function signWebhook(secret: string, id: string, timestamp: string, body: string): string {
  const key = Buffer.from(secret.slice(WEBHOOK_PREFIX.length), 'base64');
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')}`;
}
