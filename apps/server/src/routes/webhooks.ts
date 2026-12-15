// The signing secret of a webhook address, for whoever may change alerts. Reading it and rolling it
// both leave an audit row naming the host; the secret itself never goes in one.
import { webhookRollBody, webhookSecretBody } from '@fleetsight-core/contract';
import { Hono } from 'hono';
import { rollWebhookSecret, webhookSecretOf } from '../domain/alerts/index.js';
import { audited, bodyOf, may, type Vars } from './kit.js';

export const webhooks = new Hono<Vars>();

const NONE = { error: 'no alert has saved a webhook to this url' };
const hostOf = (url: string) => URL.parse(url)?.host ?? '';
const firstIssue = (issues: { message: string }[]) => ({
  error: issues[0]?.message ?? 'invalid body',
});

webhooks.post('/secret', may('alerts.write'), async (c) => {
  const parsed = webhookSecretBody.safeParse(await bodyOf<object>(c));
  if (!parsed.success) return c.json(firstIssue(parsed.error.issues), 400);
  const found = await webhookSecretOf(parsed.data.url);
  if (!found) return c.json(NONE, 404);
  await audited(c, 'webhooks.reveal', found.id, { host: hostOf(found.answer.url) });
  return c.json(found.answer);
});

webhooks.post('/roll', may('alerts.write'), async (c) => {
  const parsed = webhookRollBody.safeParse(await bodyOf<object>(c));
  if (!parsed.success) return c.json(firstIssue(parsed.error.issues), 400);
  const rolled = await rollWebhookSecret(parsed.data.url, parsed.data.keepHours);
  if (!rolled) return c.json(NONE, 404);
  if ('error' in rolled) return c.json({ error: rolled.error }, 400);
  await audited(c, 'webhooks.roll', rolled.id, {
    host: hostOf(rolled.answer.url),
    previousUntil: rolled.answer.previousUntil,
  });
  return c.json(rolled.answer);
});
