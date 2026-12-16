// The keys an owner mints for agents. A revoked key is kept rather than deleted, so the audit
// log's actor still has a row to name.
import { z } from 'zod';
import { action, role } from './access.js';
import { answer, apiError, isoDate } from './primitives.js';
import type { Route } from './route.js';

/// A key as the console lists it. The digest never leaves the server: a key is named by its prefix.
export const apiKey = answer({
  id: z.string(),
  name: z.string(),
  role,
  prefix: z.string().describe('The first characters of the token, which is how a key is read.'),
  createdBy: z.string(),
  createdAt: isoDate,
  actions: z
    .array(action)
    .describe('What this key is allowed, which is a subset of what its role allows.'),
  expiresAt: isoDate.nullable(),
  lastUsedAt: isoDate.nullable(),
  revokedAt: isoDate.nullable(),
}).meta({ id: 'ApiKey' });
export type ApiKey = z.infer<typeof apiKey>;

export const keys = answer({ keys: z.array(apiKey) }).meta({ id: 'Keys' });
export type Keys = z.infer<typeof keys>;

/// The one answer the token appears in. Nothing stores it, so whoever loses it mints another.
export const keyMade = answer({ ...apiKey.shape, secret: z.string() }).meta({ id: 'KeyMade' });
export type KeyMade = z.infer<typeof keyMade>;

/**
 * What a key is minted from. The ceiling for the role is both the default and the limit: an action
 * outside it is refused rather than dropped, so nobody is handed a key narrower than they asked for.
 */
export const newKey = z
  .object({
    name: z.string().trim().min(1),
    role: role.optional().describe('Viewer by default.'),
    actions: z.array(action).min(1).optional().describe("The role's whole ceiling by default."),
    expiresInDays: z
      .number()
      .min(1)
      .optional()
      .describe("1 up to the install's ceiling; the install's default life when absent."),
  })
  .meta({ id: 'NewKey' });
export type NewKey = z.infer<typeof newKey>;

export const KEY_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/keys',
    summary: 'Every key, live and revoked. Anyone signed in may look.',
    action: null,
    answers: { 200: keys, 401: apiError },
  },
  {
    method: 'post',
    path: '/v1/keys',
    summary: 'Mint a key. The token is in this answer and nowhere else.',
    action: 'keys.write',
    body: newKey,
    answers: { 201: keyMade, 400: apiError, 401: apiError, 403: apiError },
  },
  {
    method: 'delete',
    path: '/v1/keys/{id}',
    summary: 'Revoke a key. The row stays, so the audit log keeps its actor.',
    action: 'keys.write',
    answers: { 200: apiKey, 401: apiError, 403: apiError, 404: apiError },
  },
];
