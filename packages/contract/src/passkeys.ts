// Passkeys: a person's own list in Account, and the sign-in that asks for no address. The options
// and the answers are WebAuthn's own JSON, named only as far as this install sends or reads them.
import { z } from 'zod';
import { reauthBody, signInAnswer } from './access.js';
import { answer, apiError, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';

/// The longest name a passkey may have.
export const PASSKEY_NAME_MOST = 100;

export const passkey = answer({
  id: z.string(),
  name: z.string(),
  createdAt: isoDate,
  lastUsedAt: isoDate.nullable().describe('Null until the first sign-in with it.'),
}).meta({ id: 'Passkey' });
export type Passkey = z.infer<typeof passkey>;

export const passkeys = answer({ passkeys: z.array(passkey) }).meta({ id: 'Passkeys' });
export type Passkeys = z.infer<typeof passkeys>;

const base64url = z.string().describe('base64url, without padding.');

const userVerification = z.literal('required');

/// What `PublicKeyCredential.parseCreationOptionsFromJSON` takes.
export const passkeyCreation = answer({
  challenge: base64url,
  rp: answer({ id: z.string(), name: z.string() }),
  user: answer({ id: base64url, name: z.string(), displayName: z.string() }),
  pubKeyCredParams: z.array(answer({ type: z.literal('public-key'), alg: z.number().int() })),
  timeout: z.number().int().describe('Milliseconds.'),
  attestation: z.literal('none'),
  excludeCredentials: z
    .array(answer({ type: z.literal('public-key'), id: base64url }))
    .describe("The person's own passkeys, so one authenticator does not hold two."),
  authenticatorSelection: answer({
    residentKey: z.literal('required'),
    requireResidentKey: z.literal(true),
    userVerification,
  }),
  extensions: answer({ credProps: z.literal(true) }),
  hints: z.array(z.string()),
}).meta({ id: 'PasskeyCreation' });
export type PasskeyCreation = z.infer<typeof passkeyCreation>;

/// What `PublicKeyCredential.parseRequestOptionsFromJSON` takes. It lists no passkeys: the browser
/// offers those it holds for this console.
export const passkeyRequest = answer({
  challenge: base64url,
  rpId: z.string(),
  timeout: z.number().int().describe('Milliseconds.'),
  userVerification,
}).meta({ id: 'PasskeyRequest' });
export type PasskeyRequest = z.infer<typeof passkeyRequest>;

const credential = { id: base64url, rawId: base64url, type: z.literal('public-key') };

/// What the browser's `toJSON()` gives for a new passkey; the fields this install does not read are
/// ignored.
export const passkeyAdd = z
  .object({
    name: z.string().trim().min(1).max(PASSKEY_NAME_MOST),
    answer: z.object({
      ...credential,
      response: z.object({ clientDataJSON: base64url, attestationObject: base64url }),
      clientExtensionResults: z.object({
        credProps: z.object({ rk: z.boolean().optional() }).optional(),
      }),
    }),
  })
  .meta({ id: 'PasskeyAdd' });
export type PasskeyAdd = z.infer<typeof passkeyAdd>;

export const passkeySignIn = z
  .object({
    answer: z.object({
      ...credential,
      response: z.object({
        clientDataJSON: base64url,
        authenticatorData: base64url,
        signature: base64url,
        userHandle: base64url,
      }),
    }),
    code: z
      .string()
      .optional()
      .describe('The six-digit code or a backup code, on the second attempt.'),
  })
  .meta({ id: 'PasskeySignIn' });
export type PasskeySignIn = z.infer<typeof passkeySignIn>;

export const PASSKEY_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/auth/passkeys',
    summary: 'Your own passkeys.',
    action: null,
    answers: { 200: passkeys, 401: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/auth/passkeys/start',
    summary:
      'What the browser needs to make a passkey. Takes the password, and the code as well when two-step is on. 503 when this install cannot hold passkeys.',
    action: null,
    body: reauthBody,
    answers: {
      200: passkeyCreation,
      401: apiError,
      409: apiError,
      413: apiError,
      429: apiError,
      503: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/auth/passkeys',
    summary: 'Keep the passkey the browser made. 503 when this install cannot hold passkeys.',
    action: null,
    body: passkeyAdd,
    answers: {
      201: passkey,
      400: apiError,
      401: apiError,
      409: apiError,
      413: apiError,
      503: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/auth/passkeys/{id}/remove',
    summary:
      'Remove one of your passkeys, by typing your password or a code. Every other session of yours ends.',
    action: null,
    body: reauthBody,
    answers: {
      200: okAnswer,
      401: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
      429: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/auth/sign-in/passkey/start',
    summary:
      'What the browser needs to offer its passkeys. 503 when this install cannot hold passkeys.',
    action: null,
    answers: { 200: passkeyRequest, 413: apiError, 429: apiError, 503: apiError },
  },
  {
    method: 'post',
    path: '/v1/auth/sign-in/passkey',
    summary:
      'Open a session with a passkey. One used without a fingerprint, a face or a PIN still asks for the code when two-step is on: send the same answer again with it.',
    action: null,
    readerZone: true,
    body: passkeySignIn,
    answers: { 200: signInAnswer, 401: apiError, 413: apiError, 429: apiError, 503: apiError },
  },
];
