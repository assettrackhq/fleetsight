import { z } from 'zod';
import { appearance } from './appearance.js';
import { measurement } from './measurement.js';
import { notifying } from './notifying.js';
import { ACTIONS, PASSWORD_MIN, ROLES } from './plain/access.js';
import { zoneNamed } from './plain/day.js';
import { answer, apiError, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';

export const role = z.enum(ROLES).meta({ id: 'Role' });

export const action = z.enum(ACTIONS).meta({ id: 'Action' });

/// What this install allows wherever the console offers a choice, in the units its `FS_` variables
/// take, so a picker never offers what the server would refuse. They change only with a restart.
export const installLimits = answer({
  shareDefaultDays: z.number().int(),
  shareMostDays: z.number().int(),
  pullLongestMinutes: z.number().int(),
  recordingLongestMinutes: z.number().int(),
  cardWatchMinutes: z.number().int().describe('How long one order to play a card back runs.'),
  liveTilesMost: z.number().int(),
  unitSpanDays: z
    .number()
    .int()
    .describe("The longest span one unit's trips and sensors are read over."),
  mediaPageMost: z.number().int(),
  mailsLinks: z
    .boolean()
    .describe('Whether a link can be mailed: a relay and the address of the console are both set.'),
}).meta({ id: 'InstallLimits' });
export type InstallLimits = z.infer<typeof installLimits>;

/// Set when the session is a second one an edition opened for someone else, as "log in as" does:
/// the console then says so and offers the way back.
export const actingFor = z
  .object({
    name: z.string().describe('The person behind this session, who is not the one it is for.'),
    until: isoDate.describe('When this session ends by itself.'),
    readOnly: z.boolean().describe('Whether every write is refused for this session.'),
  })
  .meta({ id: 'ActingFor' });
export type ActingFor = z.infer<typeof actingFor>;

/// Who is signed in. The same shape answers sign-in and `GET /v1/auth/me`, so a client has one
/// place to keep the session's person.
export const me = answer({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  role,
  twoFactor: z.boolean().describe('Whether this account asks for a code at the door.'),
  /// Null until this person has saved a look: the console then keeps the one its browser holds
  /// and sends it up, rather than resetting a browser that was already set up.
  appearance: appearance.nullable(),
  /// Always a whole set: a person who never picked reads the plain one.
  measurement,
  /// Null until this person has opened the screen: the console then shows the plain set, which is
  /// what the install behaves as.
  notifying: notifying.nullable(),
  readerTimezone: z
    .string()
    .describe(
      "The IANA zone this person's days are read in: their own, the organization's, else the one the request names, else UTC.",
    ),
  organizationTimezone: z.string().nullable().describe('Null while the organization has set none.'),
  timezone: z
    .string()
    .nullable()
    .describe("This person's saved IANA zone, or null while their zone is inherited."),
  limits: installLimits,
  actingFor: actingFor.optional(),
}).meta({ id: 'Me' });
export type Me = z.infer<typeof me>;

export const profileBody = z
  .object({
    firstName: z.string().trim().min(1).max(100),
    lastName: z.string().trim().max(100),
  })
  .meta({ id: 'ProfileBody' });
export type ProfileBody = z.infer<typeof profileBody>;

export const signInBody = z
  .object({
    email: z.string(),
    password: z.string(),
    code: z
      .string()
      .optional()
      .describe('The six-digit code or a backup code, on the second attempt.'),
  })
  .meta({ id: 'SignIn' });
export type SignIn = z.infer<typeof signInBody>;

/**
 * The password was right but the account wants its second step. Saying so gives nothing away:
 * no cookie is set yet, and the answer looks the same whether the code was missing or wrong.
 */
export const twoFactorWanted = answer({ twoFactor: z.literal(true) }).meta({
  id: 'TwoFactorWanted',
});

/// Sign-in answers one of two things with the same 200: the person, or a demand for a code.
export const signInAnswer = z.union([me, twoFactorWanted]).meta({ id: 'SignInAnswer' });
export type SignInAnswer = z.infer<typeof signInAnswer>;

/// A password is changed by typing the old one, not by holding a right: nobody else may do it.
export const passwordChange = z
  .object({ current: z.string(), next: z.string().min(PASSWORD_MIN) })
  .meta({ id: 'PasswordChange' });
export type PasswordChange = z.infer<typeof passwordChange>;

/// `uri` is the whole `otpauth://` line: there is no QR picture here, so it is copied as text.
export const twoFactorStart = answer({ secret: z.string(), uri: z.string() }).meta({
  id: 'TwoFactorStart',
});
export type TwoFactorStart = z.infer<typeof twoFactorStart>;

/// Shown once, at the end of turning two-step on, and never again.
export const twoFactorConfirmed = answer({ backupCodes: z.array(z.string()) }).meta({
  id: 'TwoFactorConfirmed',
});
export type TwoFactorConfirmed = z.infer<typeof twoFactorConfirmed>;

export const codeBody = z.object({ code: z.string() }).meta({ id: 'CodeBody' });

/// A stored password remains valid proof here regardless of its length.
export const accountDeletionBody = z
  .strictObject({
    password: z.string().min(1).meta({ description: 'The current password.' }),
    code: z
      .string()
      .regex(/^\d{6}$/)
      .optional()
      .meta({ description: 'The authenticator code when two-factor authentication is enabled.' }),
  })
  .meta({ id: 'AccountDeletion' });
export type AccountDeletionBody = z.infer<typeof accountDeletionBody>;

/**
 * Proof that the person at the keyboard owns the account and not merely its open session: the
 * password, or a code from the authenticator that is already on. Either one will do, which is why
 * both are optional, and a body with neither is refused.
 */
export const reauthBody = z
  .object({ password: z.string().optional(), code: z.string().optional() })
  .meta({ id: 'Reauth' });
export type Reauth = z.infer<typeof reauthBody>;

/// Asks for a reset letter. The answer is the same whether or not the address belongs to anybody.
export const forgotBody = z.object({ email: z.string() }).meta({ id: 'ForgotBody' });
export type ForgotBody = z.infer<typeof forgotBody>;

/// The other end of the letter: the token from its link and the password to set.
export const resetBody = z
  .object({ token: z.string(), password: z.string().min(PASSWORD_MIN) })
  .meta({ id: 'ResetBody' });
export type ResetBody = z.infer<typeof resetBody>;

/// The new address to sign in with, and the proof: the password, and the code from the authenticator
/// as well when two-step is on.
export const emailChange = z
  .object({ email: z.email().max(254), password: z.string(), code: z.string().optional() })
  .meta({ id: 'EmailChange' });
export type EmailChange = z.infer<typeof emailChange>;

/// The other end of the letter to the new address: the token from its link.
export const emailConfirmBody = z.object({ token: z.string() }).meta({ id: 'EmailConfirmBody' });
export type EmailConfirmBody = z.infer<typeof emailConfirmBody>;

export const personalTimezone = z
  .strictObject({
    timezone: z
      .string()
      .nullable()
      .optional()
      .refine((zone) => zone == null || zoneNamed(zone) !== null),
  })
  .meta({ id: 'PersonalTimezone' });

export const AUTH_ROUTES: Route[] = [
  {
    method: 'post',
    path: '/v1/auth/sign-in',
    summary: 'Open a session. On success the answer carries a cookie, not a token.',
    action: null,
    readerZone: true,
    body: signInBody,
    answers: { 200: signInAnswer, 401: apiError, 413: apiError, 429: apiError },
  },
  {
    method: 'post',
    path: '/v1/auth/sign-out',
    summary: 'Close the session and clear the cookie.',
    action: null,
    answers: { 200: okAnswer, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/auth/me',
    summary: 'Who the cookie belongs to.',
    action: null,
    readerZone: true,
    answers: { 200: me, 401: apiError, 413: apiError },
  },
  {
    method: 'delete',
    path: '/v1/auth/me',
    summary:
      'Delete your own account after fresh password and second-factor proof. Refuses to remove the last owner.',
    action: null,
    body: accountDeletionBody,
    answers: { 200: okAnswer, 401: apiError, 409: apiError, 413: apiError, 429: apiError },
  },
  {
    method: 'post',
    path: '/v1/auth/password',
    summary: 'Change your own password. Every other session of yours ends.',
    action: null,
    body: passwordChange,
    answers: {
      200: okAnswer,
      400: apiError,
      401: apiError,
      409: apiError,
      413: apiError,
      429: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/auth/email',
    summary:
      'Mail a link to the address you want to sign in with. Nothing changes until it is used. 503 when the install sends no mail.',
    action: null,
    body: emailChange,
    answers: {
      200: okAnswer,
      400: apiError,
      401: apiError,
      409: apiError,
      413: apiError,
      429: apiError,
      502: apiError,
      503: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/auth/email/confirm',
    summary:
      'Change the sign-in address with the token from that link. Every other session of that person ends.',
    action: null,
    body: emailConfirmBody,
    answers: { 200: okAnswer, 400: apiError, 409: apiError, 413: apiError },
  },
  {
    method: 'put',
    path: '/v1/auth/profile',
    summary: 'Keep your own first and last name.',
    action: null,
    readerZone: true,
    body: profileBody,
    answers: { 200: me, 400: apiError, 401: apiError, 413: apiError },
  },
  {
    method: 'put',
    path: '/v1/auth/appearance',
    summary: 'Keep how your own console looks, so the next browser you sign in from matches.',
    action: null,
    body: appearance,
    answers: { 200: okAnswer, 400: apiError, 401: apiError, 413: apiError },
  },
  {
    method: 'put',
    path: '/v1/auth/measurement',
    summary: 'Keep the units you read speeds, distances, volumes and temperatures in.',
    action: null,
    body: measurement,
    answers: { 200: okAnswer, 400: apiError, 401: apiError, 413: apiError },
  },
  {
    method: 'put',
    path: '/v1/auth/timezone',
    summary: 'Keep your own IANA time zone, or null to inherit one.',
    action: null,
    body: personalTimezone,
    answers: { 200: okAnswer, 400: apiError, 401: apiError, 413: apiError },
  },
  {
    method: 'put',
    path: '/v1/auth/notifying',
    summary: 'Where your own alarms reach you, and which ones are worth it.',
    action: null,
    body: notifying,
    answers: { 200: okAnswer, 400: apiError, 401: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/auth/2fa/start',
    summary: 'The secret to type into an authenticator. Nothing is on until it is confirmed.',
    action: null,
    body: reauthBody,
    answers: { 200: twoFactorStart, 401: apiError, 409: apiError, 413: apiError, 429: apiError },
  },
  {
    method: 'post',
    path: '/v1/auth/2fa/confirm',
    summary: 'Prove the secret arrived, and take the backup codes.',
    action: null,
    body: codeBody,
    answers: {
      200: twoFactorConfirmed,
      400: apiError,
      401: apiError,
      409: apiError,
      413: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/auth/2fa/off',
    summary: 'Turn your own second step off, by typing your password or a code.',
    action: null,
    body: reauthBody,
    answers: { 200: okAnswer, 401: apiError, 409: apiError, 413: apiError, 429: apiError },
  },
  {
    method: 'post',
    path: '/v1/auth/forgot',
    summary:
      'Mail a reset link to this address if somebody signs in with it. 503 when the install sends no mail.',
    action: null,
    body: forgotBody,
    answers: { 200: okAnswer, 413: apiError, 503: apiError },
  },
  {
    method: 'post',
    path: '/v1/auth/reset',
    summary:
      'Set a new password with the token from a reset letter. Every session of that person ends.',
    action: null,
    body: resetBody,
    answers: { 200: okAnswer, 400: apiError, 413: apiError },
  },
];
