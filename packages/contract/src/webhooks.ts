// The signing secret of a webhook address, kept by the server one per address and never part of an
// alert. Deliveries follow Standard Webhooks: `webhook-id`, `webhook-timestamp`, `webhook-signature`.
import { z } from 'zod';
import { ALERT_URL_MAX } from './alerts.js';
import { answer, apiError, isoDate } from './primitives.js';
import type { Route } from './route.js';

export const webhookSecretBody = z
  .object({ url: z.string().max(ALERT_URL_MAX) })
  .meta({ id: 'WebhookSecretBody' });
export type WebhookSecretBody = z.infer<typeof webhookSecretBody>;

export const webhookRollBody = z
  .object({
    url: z.string().max(ALERT_URL_MAX),
    keepHours: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe("How long the old secret still signs; left out, the install's default."),
  })
  .meta({ id: 'WebhookRollBody' });
export type WebhookRollBody = z.infer<typeof webhookRollBody>;

/// `previousUntil` is when the secret before this one stops signing; null when only this one does.
export const webhookSecret = answer({
  url: z.string(),
  secret: z.string().describe('whsec_ and the base64 key, as Standard Webhooks libraries take it.'),
  previousUntil: isoDate.nullable(),
}).meta({ id: 'WebhookSecret' });
export type WebhookSecret = z.infer<typeof webhookSecret>;

export const WEBHOOK_ROUTES: Route[] = [
  {
    method: 'post',
    path: '/v1/webhooks/secret',
    summary:
      'The signing secret of a webhook address an alert holds. Reading it leaves an audit row.',
    action: 'alerts.write',
    body: webhookSecretBody,
    answers: {
      200: webhookSecret,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/webhooks/roll',
    summary:
      'A new signing secret for a webhook address; the old one goes on signing beside it for `keepHours`.',
    action: 'alerts.write',
    body: webhookRollBody,
    answers: {
      200: webhookSecret,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
];
