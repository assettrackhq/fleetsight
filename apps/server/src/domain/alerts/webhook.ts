// The webhook: a fixed, versioned payload, signed by Standard Webhooks with the address's own
// secret, posted to the address the alert holds. Neither the address nor anything the receiver answered goes in the
// result: people who may not change alerts read the firing.
import type { AlertAction } from '@fleetsight-core/contract';
import { limits } from '../../config/limits.js';
import { SECOND_MS } from '../../config/time.js';
import { postSigned } from '../../infra/outbound.js';
import { signWebhook } from '../../infra/signature.js';
import type { Scene } from './deeds.js';
import { signingSecrets } from './endpoints.js';
import { Hopeless, type Result } from './tries.js';
import { valuesOf } from './values.js';

/// `delivery` is the action row's id, the same on every try and sent as `webhook-id` too, so a
/// receiver can drop a retry.
export async function payloadOf({ firing, card }: Scene, delivery: string) {
  const values = await valuesOf(firing, card);
  return {
    version: 1,
    delivery,
    alert: { id: firing.alertId, name: firing.alertName, level: firing.level },
    firing: {
      id: firing.id,
      at: firing.at.toISOString(),
      edge: firing.edge,
      status: firing.status,
    },
    unit: { id: firing.vehicleId, name: firing.unitName, plate: values.plate ?? null },
    trigger: firing.trigger,
    values,
    card: card ? { id: card, link: values.link ?? null } : null,
  };
}

const RETRIED = (status: number) => status === 408 || status === 429 || status >= 500;

export async function webhook(
  action: Extract<AlertAction, { kind: 'webhook' }>,
  scene: Scene,
  delivery: string,
  now: Date,
): Promise<Result> {
  if (!action.url) throw new Hopeless('the webhook has no url');
  const body = JSON.stringify(await payloadOf(scene, delivery));
  const secrets = await signingSecrets(action.url, now);
  /// The moment of this try, not the firing's: a receiver refuses a timestamp far from its clock,
  /// and a retry hours later is still a fresh send.
  const timestamp = String(Math.floor(Date.now() / SECOND_MS));
  const answer = await postSigned(
    action.url,
    body,
    {
      'content-type': 'application/json',
      'webhook-id': delivery,
      'webhook-timestamp': timestamp,
      'webhook-signature': secrets.map((s) => signWebhook(s, delivery, timestamp, body)).join(' '),
    },
    limits.webhook.deadline,
  ).catch((err: NodeJS.ErrnoException) => {
    /// A network error's message names the host, which the result must not hold.
    throw new Error(`the endpoint did not answer${err.code ? ` (${err.code})` : ''}`);
  });
  if ('refused' in answer) throw new Hopeless(answer.refused);
  const { status } = answer;
  if (status >= 200 && status < 300) return { status };
  if (RETRIED(status)) throw new Error(`the endpoint answered ${status}`);
  throw new Hopeless(`the endpoint answered ${status}`);
}
