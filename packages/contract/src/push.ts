// A notification pushed to a browser with no console tab open. The push itself carries nothing:
// the service worker asks `latest` what to show, so no alarm ever passes through the browser
// maker's servers and there is nothing to encrypt for them.
import { z } from 'zod';
import { answer, apiError, okAnswer } from './primitives.js';
import type { Route } from './route.js';
import { alarm } from './stream.js';

export const pushKey = answer({
  /// The install's VAPID public key, base64url, as `PushManager.subscribe` takes it.
  key: z.string(),
}).meta({ id: 'PushKey' });
export type PushKey = z.infer<typeof pushKey>;

/// The part of a `PushSubscription` the server uses. Its keys are for a payload, and there is none.
export const pushEndpoint = z.object({ endpoint: z.url() }).meta({ id: 'PushEndpoint' });
export type PushEndpoint = z.infer<typeof pushEndpoint>;

export const latestAlarm = answer({ alarm: alarm.nullable() }).meta({ id: 'LatestAlarm' });
export type LatestAlarm = z.infer<typeof latestAlarm>;

export const PUSH_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/push/key',
    summary: 'The key a browser subscribes with.',
    action: null,
    answers: { 200: pushKey, 401: apiError, 413: apiError },
  },
  {
    method: 'put',
    path: '/v1/push/subscription',
    summary: 'Push this browser your alarms. 400 is a push service this install does not send to.',
    action: null,
    body: pushEndpoint,
    answers: { 200: okAnswer, 400: apiError, 401: apiError, 413: apiError },
  },
  {
    method: 'delete',
    path: '/v1/push/subscription',
    summary: 'Stop pushing to this browser.',
    action: null,
    body: pushEndpoint,
    answers: { 200: okAnswer, 401: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/push/latest',
    summary: 'The newest alarm you asked to hear about, which a pushed notification shows.',
    action: null,
    answers: { 200: latestAlarm, 401: apiError, 413: apiError },
  },
];
