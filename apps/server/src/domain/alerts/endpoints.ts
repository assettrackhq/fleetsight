// The webhook addresses alerts post to, each with its own signing secret, so one receiver holding
// its secret cannot sign as this install to another. The secret never travels with an alert: whoever
// may change alerts reads or rolls it here, and the sender reads it at the moment it signs.
import type { WebhookSecret } from '@fleetsight-core/contract';
import { eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { HOUR_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { type WebhookEndpointRow, webhookEndpoint } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { newWebhookSecret } from '../../infra/signature.js';
import type { Refusal } from './validate.js';

/// The address as an alert stores it, so a typed one finds the row its save made.
const normal = (url: string) => URL.parse(url)?.href ?? url;

const rowOf = async (url: string): Promise<WebhookEndpointRow | undefined> =>
  (
    await db
      .select(columns(webhookEndpoint))
      .from(webhookEndpoint)
      .where(eq(webhookEndpoint.url, url))
  )[0];

/** The address's row, made with a new secret the first time anything names it. */
export async function endpointOf(url: string): Promise<WebhookEndpointRow> {
  await db
    .insert(webhookEndpoint)
    .values({ id: newId(), url, secret: newWebhookSecret() })
    .onConflictDoNothing();
  return (await rowOf(url)) as WebhookEndpointRow;
}

/** Every secret a delivery to `url` is signed with at `now`: the current one, then the old one while it lasts. */
export async function signingSecrets(url: string, now: Date): Promise<string[]> {
  const row = await endpointOf(url);
  const old = row.previous && row.previousUntil && row.previousUntil > now ? [row.previous] : [];
  return [row.secret, ...old];
}

const shown = (row: WebhookEndpointRow, now: Date): WebhookSecret => ({
  url: row.url,
  secret: row.secret,
  previousUntil:
    row.previousUntil && row.previousUntil > now ? row.previousUntil.toISOString() : null,
});

/** The secret of an address some alert's save made; undefined for an address none did. */
export async function webhookSecretOf(url: string, now = new Date()) {
  const row = await rowOf(normal(url));
  return row && { id: row.id, answer: shown(row, now) };
}

/**
 * A new secret for the address. The old one goes on signing for `keepHours`, the install's default
 * when left out; 0 stops it at once, for a secret that leaked.
 */
export async function rollWebhookSecret(
  url: string,
  keepHours: number | undefined,
  now = new Date(),
): Promise<{ id: string; answer: WebhookSecret } | Refusal | undefined> {
  const keep = keepHours ?? limits.webhook.keepHours;
  if (keep > limits.webhook.keepHoursMost)
    return {
      error: `the old secret may sign for ${limits.webhook.keepHoursMost} hours at the most`,
    };
  const row = await rowOf(normal(url));
  if (!row) return undefined;
  const [rolled] = await db
    .update(webhookEndpoint)
    .set({
      secret: newWebhookSecret(),
      previous: keep > 0 ? row.secret : null,
      previousUntil: keep > 0 ? new Date(now.getTime() + keep * HOUR_MS) : null,
      rolledAt: now,
    })
    .where(eq(webhookEndpoint.id, row.id))
    .returning();
  return rolled && { id: rolled.id, answer: shown(rolled, now) };
}
