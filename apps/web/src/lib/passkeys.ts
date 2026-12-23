// The browser's own passkey dialogs, with WebAuthn's JSON on both sides.
import type { PasskeyAdd, PasskeyCreation, PasskeyRequest, PasskeySignIn } from '@routly/contract';
import { m } from '@/paraglide/messages.js';

/// The browser gave no passkey, with a sentence the person can read.
export class PasskeyError extends Error {}

/// Whether this page and this browser can use a passkey: one belongs to a single origin, and a
/// browser without the JSON calls is left to the password.
export function passkeysWork(origin: string | null | undefined): boolean {
  return (
    !!origin &&
    origin === globalThis.location?.origin &&
    typeof PublicKeyCredential !== 'undefined' &&
    'parseCreationOptionsFromJSON' in PublicKeyCredential &&
    'parseRequestOptionsFromJSON' in PublicKeyCredential &&
    'toJSON' in PublicKeyCredential.prototype
  );
}

/// What the person reads when the browser gives no passkey, or null when they closed its dialog,
/// which the browser does not tell from a dialog left too long.
export function browserRefusal(failed: unknown): string | null {
  const name = failed instanceof Error ? failed.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError') return null;
  if (name === 'InvalidStateError') return m.account_error_passkey_held();
  if (name === 'ConstraintError' || name === 'NotSupportedError')
    return m.account_error_passkey_unsupported();
  return m.account_error_passkey_failed();
}

/// The credential as JSON, or null when the person closed the browser's dialog.
async function answerOf<T>(asking: Promise<Credential | null>): Promise<T | null> {
  try {
    const made = await asking;
    return made ? ((made as PublicKeyCredential).toJSON() as T) : null;
  } catch (failed) {
    const why = browserRefusal(failed);
    if (why === null) return null;
    throw new PasskeyError(why);
  }
}

export const makePasskey = (options: PasskeyCreation) =>
  answerOf<PasskeyAdd['answer']>(
    navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
    }),
  );

export const askPasskey = (options: PasskeyRequest) =>
  answerOf<PasskeySignIn['answer']>(
    navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
    }),
  );
