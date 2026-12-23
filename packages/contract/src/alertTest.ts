// The alert test: what an alert, saved or not, would have fired on one unit over its last days.
// Nothing is written, so no firing, action or audit row comes of it.
import { z } from 'zod';
import { ALERT_EDGES, alertBody } from './alerts.js';
import { answer, apiError, isoDate } from './primitives.js';
import type { Route } from './route.js';

/// `late` never applies: a test reads history, which is all past.
export const TEST_FIRING_STATUS = ['fired', 'cooled', 'capped'] as const;

export const alertTestBody = z
  .object({ alert: alertBody, unitId: z.string(), days: z.number().int().min(1) })
  .meta({ id: 'AlertTestBody' });
export type AlertTestBody = z.infer<typeof alertTestBody>;

export const testFiring = answer({
  at: isoDate,
  edge: z.enum(ALERT_EDGES),
  status: z.enum(TEST_FIRING_STATUS),
  trigger: z.record(z.string(), z.unknown()),
}).meta({ id: 'TestFiring' });
export type TestFiring = z.infer<typeof testFiring>;

/// `total` counts every firing the window held; `firings` lists the oldest first, cut at the
/// install's limit, and `more` says it was cut.
export const alertTest = answer({
  from: isoDate,
  to: isoDate,
  firings: z.array(testFiring),
  total: z.number().int(),
  more: z.boolean(),
}).meta({ id: 'AlertTest' });
export type AlertTest = z.infer<typeof alertTest>;

export const ALERT_TEST_ROUTES: Route[] = [
  {
    method: 'post',
    path: '/v1/alerts/test',
    summary: 'What an alert would have fired on one unit over its last days; nothing is written.',
    action: 'alerts.write',
    body: alertTestBody,
    answers: {
      200: alertTest,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
];
