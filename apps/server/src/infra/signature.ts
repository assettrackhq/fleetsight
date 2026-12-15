// The HMAC the gateway puts on every batch, checked byte for byte the same way.
// Must match gateway/internal/sink/transport.go: hex sha256 over "<timestamp>.<body>".
import { createHmac, timingSafeEqual } from 'node:crypto';
import { state } from '../ports/index.js';

export const MAX_SKEW_S = 300;

/**
 * True the first time this signature is seen, false for a replay of the same signed bytes. The
 * skew window is five minutes wide, so a batch captured on the wire is otherwise worth sending
 * again until it closes.
 */
export function firstTime(signature: string): Promise<boolean> {
  /// Kept only while its timestamp would still pass the skew check either side of ours.
  return state().add(`sig:${signature}`, true, MAX_SKEW_S * 2 * 1000);
}

/** Lets the signature be used again, for a batch the install failed to keep. */
export async function forget(signature: string): Promise<void> {
  await state().delete(`sig:${signature}`);
}

/** `sha256=<hex>` over "<timestamp>.<body>": what verify() expects and a webhook receiver checks. */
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
  if (Math.abs(now / 1000 - sent) > MAX_SKEW_S)
    return { ok: false, why: 'timestamp too far from ours' };

  const want = Buffer.from(sign(secret, timestamp, body));
  const got = Buffer.from(signature);
  // Length has to match before timingSafeEqual, and comparing lengths is not a leak: the
  // length of a signature is fixed and public.
  if (want.length !== got.length || !timingSafeEqual(want, got))
    return { ok: false, why: 'signature' };
  return { ok: true };
}
