// Who may sign in, with what role, and the invitations still outstanding. A 409 is a conflict with
// who is already here: the last owner demoted or removed, a person removing themselves, an address
// somebody already signs in with.
import { z } from 'zod';
import { action, role } from './access.js';
import { answer, apiError, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';

/// A person as the console lists them. No password hash and no TOTP secret ever leave the server,
/// only whether there is one.
export const user = answer({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role,
  twoFactor: z.boolean(),
  lastSeenAt: isoDate.nullable(),
  createdAt: isoDate,
}).meta({ id: 'User' });
export type User = z.infer<typeof user>;

/**
 * An outstanding invitation. `link` is the whole thing — the server mails it when a relay is
 * configured, and either way whoever invited can hand it over — and it is null on every invitation
 * the server lists, because only a hash of the token is kept. A link is shown when it is minted,
 * and after that a new one has to be minted.
 */
export const invite = answer({
  id: z.string(),
  email: z.string(),
  role,
  link: z.string().nullable(),
  invitedBy: z.string().describe("The inviter's name, or a note that the account is gone."),
  createdAt: isoDate,
  expiresAt: isoDate,
}).meta({ id: 'Invite' });
export type Invite = z.infer<typeof invite>;

/// An invitation at the moment its link exists, which is the only moment it does. `delivered` says
/// whether the relay took a letter carrying it; false means this link is the only copy there is.
export const mintedInvite = invite.extend({ delivered: z.boolean() }).meta({ id: 'MintedInvite' });
export type MintedInvite = z.infer<typeof mintedInvite>;

export const people = answer({ users: z.array(user), invites: z.array(invite) }).meta({
  id: 'People',
});
export type People = z.infer<typeof people>;

/// What the caller's role may do, so a console greys a button out instead of guessing.
export const allowed = answer({
  role,
  actions: z.array(action).describe('Every action this server knows.'),
  allowed: z.array(action).describe('The subset this role holds.'),
}).meta({ id: 'Allowed' });
export type Allowed = z.infer<typeof allowed>;

export const newInvite = z.object({ email: z.string(), role }).meta({ id: 'NewInvite' });
export type NewInvite = z.infer<typeof newInvite>;

/// Only what the call carries is touched, as everywhere else a screen sends one field at a time.
export const userPatch = z
  .object({ role: role.optional(), name: z.string().optional() })
  .meta({ id: 'UserPatch' });
export type UserPatch = z.infer<typeof userPatch>;

/// The far end of an invitation link: whoever holds the token chooses their own name and password,
/// because nobody else should ever type it for them.
export const joinBody = z
  .object({ token: z.string(), name: z.string(), password: z.string() })
  .meta({ id: 'Join' });
export type Join = z.infer<typeof joinBody>;

export const PEOPLE_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/users',
    summary: 'Everybody who may sign in, and the invitations nobody has accepted yet.',
    action: null,
    answers: { 200: people, 401: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/users/allowed',
    summary: "What the caller's role may do.",
    action: null,
    answers: { 200: allowed, 401: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/users/invites',
    summary: 'Invite somebody. The answer carries the link, once, and says whether it was mailed.',
    action: 'users.write',
    body: newInvite,
    answers: {
      201: mintedInvite,
      400: apiError,
      401: apiError,
      403: apiError,
      409: apiError,
      413: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/users/invites/{id}/link',
    summary: 'Mint a fresh link for an invitation and retire the old one.',
    action: 'users.write',
    answers: {
      200: mintedInvite,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
    },
  },
  {
    method: 'delete',
    path: '/v1/users/invites/{id}',
    summary: 'Withdraw an invitation.',
    action: 'users.write',
    answers: { 200: okAnswer, 401: apiError, 403: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'patch',
    path: '/v1/users/{id}',
    summary: "Rename somebody, or change their role. The last owner's role stays.",
    action: 'users.write',
    body: userPatch,
    answers: {
      200: user,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
    },
  },
  {
    method: 'delete',
    path: '/v1/users/{id}',
    summary: 'Remove somebody. Not yourself, and not the last owner.',
    action: 'users.write',
    answers: {
      200: okAnswer,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/users/join',
    summary: 'Accept an invitation: a name and a password against a token. No session needed.',
    action: null,
    body: joinBody,
    answers: { 201: okAnswer, 400: apiError, 413: apiError },
  },
];
