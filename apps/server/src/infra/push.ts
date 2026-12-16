// Web Push without a payload (RFC 8030, VAPID per RFC 8292). The browser is only woken; its service
// worker asks `/v1/push/latest` what to show, so nothing needs encrypting for the push service and
// no alarm passes through a third party. Each organisation's key pair is made once and kept in its
// own `setting` row.
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type JsonWebKeyInput,
  type KeyObject,
  sign,
} from 'node:crypto';
import { eq } from 'drizzle-orm';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { HOUR_S, SECOND_MS } from '../config/time.js';
import { columns, db } from '../db/client.js';
import { currentOrg } from '../db/org.js';
import { setting } from '../db/schema.js';

interface Vapid {
  publicKey: string;
  privateKey: KeyObject;
}

/// RFC 8292 lets a push service refuse a token that lives longer than a day.
const TOKEN_LIFE_S = 12 * HOUR_S;

const cached = new Map<string, Vapid>();

/// Uncompressed P-256 point, which is what `applicationServerKey` and the `k=` parameter take.
function rawPublic(key: KeyObject): string {
  const jwk = key.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x ?? '', 'base64url');
  const y = Buffer.from(jwk.y ?? '', 'base64url');
  return Buffer.concat([Buffer.from([4]), x, y]).toString('base64url');
}

export async function vapid(): Promise<Vapid> {
  const org = currentOrg();
  const known = cached.get(org);
  if (known) return known;
  const row = (await db.select(columns(setting)).from(setting).where(eq(setting.key, 'vapid')))[0];
  let privateKey: KeyObject;
  if (row) {
    privateKey = createPrivateKey({ key: row.value, format: 'jwk' } as JsonWebKeyInput);
  } else {
    privateKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
    const value = privateKey.export({ format: 'jwk' });
    await db
      .insert(setting)
      .values({ key: 'vapid', value, updatedAt: new Date() })
      .onConflictDoNothing();
    /// Two processes starting at once: whichever wrote first is the key every browser holds.
    const kept = (
      await db.select(columns(setting)).from(setting).where(eq(setting.key, 'vapid'))
    )[0];
    if (kept) privateKey = createPrivateKey({ key: kept.value, format: 'jwk' } as JsonWebKeyInput);
  }
  const pair = { publicKey: rawPublic(createPublicKey(privateKey)), privateKey };
  cached.set(org, pair);
  return pair;
}

/// Only the push services named in limits: the endpoint is whatever a browser handed over.
export function isPushService(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  return limits.push.hosts.some(
    (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
  );
}

/// Who a push service writes to about misuse. A console URL when there is one, the mail sender if
/// not; some services refuse a token with neither.
const contact = (): string =>
  env.consoleUrl.startsWith('https://')
    ? env.consoleUrl
    : `mailto:${env.mailFrom || 'push@localhost'}`;

function token(audience: string, key: KeyObject): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: audience,
    exp: Math.floor(Date.now() / SECOND_MS) + TOKEN_LIFE_S,
    sub: contact(),
  })}`;
  const signature = sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' });
  return `${body}.${signature.toString('base64url')}`;
}

export type Pushed = 'sent' | 'gone' | 'failed';

/** Wakes one browser. `gone` is a subscription the service no longer knows, to be forgotten. */
export async function push(endpoint: string): Promise<Pushed> {
  if (!isPushService(endpoint)) return 'gone';
  const keys = await vapid();
  try {
    const answer = await fetch(endpoint, {
      method: 'POST',
      headers: {
        TTL: String(Math.round(limits.push.ttl / SECOND_MS)),
        Urgency: 'high',
        Authorization: `vapid t=${token(new URL(endpoint).origin, keys.privateKey)}, k=${keys.publicKey}`,
      },
      signal: AbortSignal.timeout(limits.push.deadline),
    });
    if (answer.status === 404 || answer.status === 410) return 'gone';
    return answer.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
