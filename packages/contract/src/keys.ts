// API keys, each a person's own: its owner mints and revokes it under /v1/auth/keys, and whoever
// may manage keys lists and revokes anyone's under /v1/keys. A revoked key is kept rather than
// deleted, so the audit log's actor still has a row to name.
import { z } from 'zod';
import { action, role } from './access.js';
import { answer, apiError, isoDate } from './primitives.js';
import type { Route } from './route.js';

/// A key as the console lists it. The digest never leaves the server: a key is named by its prefix.
export const apiKey = answer({
  id: z.string(),
  name: z.string(),
  role: role.describe("The owner's role as it stands now; a key with no owner keeps its own."),
  prefix: z.string().describe('The first characters of the token, which is how a key is read.'),
  ownerId: z
    .string()
    .nullable()
    .describe('The person the key acts for. Null only on a key that no longer works.'),
  ownerName: z.string().nullable(),
  createdBy: z.string(),
  createdAt: isoDate,
  actions: z
    .array(action)
    .describe("What this key is allowed: its owner's role inside the key ceiling."),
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

/// What a key is minted from: a name. It acts as the person who mints it, so there is nothing else
/// to choose.
export const newKey = z.object({ name: z.string().trim().min(1).max(120) }).meta({ id: 'NewKey' });
export type NewKey = z.infer<typeof newKey>;

export const keysQuery = z.object({
  owner: z.string().optional().describe("Only this person's keys, by their id."),
});

export const KEY_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/auth/keys',
    summary: "The caller's own live keys.",
    action: null,
    answers: { 200: keys, 401: apiError },
  },
  {
    method: 'post',
    path: '/v1/auth/keys',
    summary:
      'Mint a key that acts as the caller. The token is in this answer and nowhere else. ' +
      'Refused in a session opened for someone else.',
    action: null,
    body: newKey,
    answers: { 201: keyMade, 400: apiError, 401: apiError, 403: apiError },
  },
  {
    method: 'delete',
    path: '/v1/auth/keys/{id}',
    summary: "Revoke one of the caller's own keys; anyone else's answers 404.",
    action: null,
    answers: { 200: apiKey, 401: apiError, 404: apiError },
  },
  {
    method: 'get',
    path: '/v1/keys',
    summary: "Every person's keys, live and revoked, each with its owner.",
    action: 'keys.write',
    query: keysQuery,
    answers: { 200: keys, 401: apiError, 403: apiError },
  },
  {
    method: 'delete',
    path: '/v1/keys/{id}',
    summary: "Revoke anyone's key. The row stays, so the audit log keeps its actor.",
    action: 'keys.write',
    answers: { 200: apiKey, 401: apiError, 403: apiError, 404: apiError },
  },
];
