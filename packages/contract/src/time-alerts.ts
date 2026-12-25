import { z } from 'zod';
import { ROLES } from './plain/access.js';
import { answer, apiError, pageQuery } from './primitives.js';
import type { Route } from './route.js';

export const TIME_OCCURRENCE_STATES = [
  'pending',
  'sent',
  'partial',
  'failed',
  'missed',
  'cancelled',
] as const;
export const TIME_DELIVERY_STATES = ['pending', 'sent', 'failed', 'missed', 'skipped'] as const;
const wallTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Wall time must be HH:mm.')
  .describe('IANA-zone local wall time. A repeated local wall uses its first real instant.');
const days = z
  .array(z.number().int().min(1).max(7))
  .min(1, 'Choose at least one weekday.')
  .max(7)
  .refine((list) => new Set(list).size === list.length, {
    message: 'Choose each weekday only once.',
  });
const personIds = z
  .array(z.string().min(1))
  .min(1, 'Choose at least one active console recipient.')
  .max(200);
/** Deliberately no unit/evaluation fields or recipient addresses: people are resolved in the live org. */
const writableTimeAlert = {
  name: z.string().trim().min(1, 'Name is required.').max(120),
  wallTime,
  days,
  subject: z.string().trim().min(1, 'Subject is required.').max(200),
  body: z.string().trim().min(1, 'Body is required.').max(4000),
  enabled: z.boolean(),
};
export const createTimeAlertBody = z
  .object({ ...writableTimeAlert, recipientIds: personIds })
  .meta({
    id: 'CreateTimeAlertBody',
  });
export type CreateTimeAlertBody = z.infer<typeof createTimeAlertBody>;
/// A saved membership retains removed recipients, including an empty one after the last removal.
export const timeAlertBody = z
  .object({ ...writableTimeAlert, recipientIds: z.array(z.string().min(1)).max(200) })
  .meta({ id: 'TimeAlertBody' });
export type TimeAlertBody = z.infer<typeof timeAlertBody>;

export const timeAlert = answer({
  id: z.string(),
  name: z.string(),
  wallTime,
  days,
  zone: z.string().describe('The organisation IANA zone used to resolve this clock.'),
  subject: z.string(),
  body: z.string(),
  recipientIds: z
    .array(z.string().min(1))
    .max(200)
    .describe(
      'Saved membership; removing the last person disables the alert and may leave this empty.',
    ),
  enabled: z.boolean(),
  nextAt: z.iso.datetime().nullable(),
  lastAt: z.iso.datetime().nullable(),
  createdBy: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
}).meta({ id: 'TimeAlert' });
export type TimeAlert = z.infer<typeof timeAlert>;
export const timeAlerts = answer({ alerts: z.array(timeAlert) }).meta({ id: 'TimeAlerts' });

export const timeRecipient = answer({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  role: z
    .enum(ROLES)
    .nullable()
    .describe(
      'The role when this occurrence was saved; null only if its person was already unavailable.',
    ),
  status: z.enum(TIME_DELIVERY_STATES),
  error: z
    .string()
    .optional()
    .describe('The provider or eligibility reason, without an authentication secret.'),
}).meta({ id: 'TimeRecipient' });
export const timeOccurrence = answer({
  id: z.string(),
  alertId: z.string(),
  alertName: z.string(),
  wall: z.string(),
  zone: z.string(),
  scheduledAt: z.iso
    .datetime()
    .nullable()
    .describe('Null when this local wall did not occur in a DST gap.'),
  subject: z.string(),
  body: z.string(),
  recipients: z.array(timeRecipient),
  status: z.enum(TIME_OCCURRENCE_STATES),
  result: z.string(),
  tries: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
}).meta({ id: 'TimeOccurrence' });
export type TimeOccurrence = z.infer<typeof timeOccurrence>;
export const timeOccurrences = answer({
  occurrences: z.array(timeOccurrence),
  total: z.number().int().nonnegative(),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
}).meta({ id: 'TimeOccurrences' });
export type TimeOccurrences = z.infer<typeof timeOccurrences>;
export type TimeAlerts = z.infer<typeof timeAlerts>;
export const timeRefusal = answer({
  error: z.string(),
  field: z
    .enum(['name', 'wallTime', 'days', 'subject', 'body', 'recipientIds', 'mail', 'enabled'])
    .optional(),
}).meta({ id: 'TimeRefusal' });
export type TimeRefusal = z.infer<typeof timeRefusal>;
const summary =
  'A fixed organisation-zone weekday letter to explicit people, never a unit or report evaluation.';
const refused = { 401: apiError, 403: apiError, 413: apiError };
export const TIME_ALERT_ROUTES = [
  {
    method: 'get',
    path: '/v1/time-alerts',
    summary,
    action: 'alerts.read',
    answers: { 200: timeAlerts, ...refused },
  },
  {
    method: 'post',
    path: '/v1/time-alerts',
    summary,
    action: 'alerts.write',
    body: createTimeAlertBody,
    answers: { 201: timeAlert, 400: timeRefusal, ...refused },
  },
  {
    method: 'put',
    path: '/v1/time-alerts/{id}',
    summary,
    action: 'alerts.write',
    body: createTimeAlertBody,
    answers: { 200: timeAlert, 400: timeRefusal, 404: apiError, ...refused },
  },
  {
    method: 'get',
    path: '/v1/time-alerts/{id}',
    summary,
    action: 'alerts.read',
    answers: { 200: timeAlert, 404: apiError, ...refused },
  },
  {
    method: 'get',
    path: '/v1/time-alerts/history',
    summary,
    action: 'alerts.read',
    query: pageQuery,
    answers: { 200: timeOccurrences, ...refused },
  },
  {
    method: 'get',
    path: '/v1/time-alerts/{id}/occurrences',
    summary,
    action: 'alerts.read',
    query: pageQuery,
    answers: { 200: timeOccurrences, 404: apiError, ...refused },
  },
  {
    method: 'post',
    path: '/v1/time-alerts/{id}/occurrences/{occurrenceId}/retry',
    summary,
    action: 'alerts.write',
    body: z.object({}),
    answers: { 200: timeOccurrence, 404: apiError, 409: apiError, ...refused },
  },
] as const satisfies readonly Route[];
