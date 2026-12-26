import { addressOf } from '@/api/install';
import { type RouteHref, to } from '@/navigation/routes';

/** Only an install that can safely receive a password is shown or carried between screens. */
export function installOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    return addressOf(value);
  } catch {
    return null;
  }
}

/** Joining creates credentials, never a session; the existing sign-in must still succeed. */
export function signInAfterJoin(base: string): RouteHref<'signIn'> {
  const origin = installOrigin(base);
  if (!origin) throw new Error('A validated install is required before sign-in.');
  return to('signIn', { base: origin });
}
