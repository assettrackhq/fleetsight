import * as Store from 'expo-secure-store';
import { ApiError } from './client';

/**
 * The Keychain copy is the only one: the app's own requests and the video player, which opens its
 * own connection, both send it by hand, and the platform's cookie jar is never used.
 */
export const INSTALL = 'routly.install';

const JAR = /fs_session=([^;,]+)/;

export const cookieOf = (answer: Response): string | null => {
  const header = answer.headers.get('set-cookie');
  return header?.match(JAR)?.[1] ?? null;
};

/**
 * The password, the cookie and every clip travel over this address, so anything but TLS is
 * refused outright. A development build may still point at a plain-http install on a desk.
 * Only the named hosted fixture may use its own reserved address in the signed Release build.
 */
export const addressOf = (typed: string): string => {
  const trimmed = typed.trim().replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ApiError(
      0,
      'That is not an install address. It looks like https://fleet.example.com.',
    );
  }
  if (url.protocol === 'https:') return trimmed;
  // This opt-in reserved origin never reaches a real service; any other plain-http release
  // address remains prohibited even when the fixture flag was accidentally supplied.
  if (
    __DEV__ &&
    url.protocol === 'http:' &&
    process.env.EXPO_PUBLIC_MOBILE_FIXTURE !== 'navigation'
  )
    return trimmed;
  if (process.env.EXPO_PUBLIC_MOBILE_FIXTURE === 'navigation') {
    // Keep this require inside the exact opt-in: ordinary production must not reference even the
    // reserved origin, let alone the fixture payload or transport.
    const { FIXTURE_ORIGIN } = require('./fixture-origin.ts');
    if (process.env.EXPO_PUBLIC_ROUTLY_URL === FIXTURE_ORIGIN && url.origin === FIXTURE_ORIGIN) {
      return trimmed;
    }
  }
  throw new ApiError(
    0,
    'An install address must start with https:// — a password sent over http is readable on the way.',
  );
};

/**
 * The install URL on its own, for the sign-in form, which needs it before there is a session.
 * A build may name one install; a signed-in one takes it over, which is why the store wins.
 */
export const lastInstall = async (): Promise<string> => {
  const held = (await Store.getItemAsync(INSTALL)) ?? process.env.EXPO_PUBLIC_ROUTLY_URL ?? '';
  if (!held) return '';
  try {
    return addressOf(held);
  } catch {
    return '';
  }
};
