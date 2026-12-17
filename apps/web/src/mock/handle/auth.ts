import { me, users } from '../fixtures';
import type { Body } from './index.js';

export function handleAuth(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  _query: URLSearchParams,
  body: Body,
  _seg: string[],
): unknown {
  if (root === 'auth') {
    if (one === 'me') return me;
    if (one === 'profile' && method === 'PUT') {
      const firstName = String(body.firstName ?? '').trim();
      const lastName = String(body.lastName ?? '').trim();
      Object.assign(me, { firstName, lastName, name: `${firstName} ${lastName}` });
      const row = users.find((u) => u.id === me.id);
      if (row) row.name = me.name;
      return me;
    }
    if (one === '2fa' && two === 'start') {
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
      const secret = Array.from(
        { length: 32 },
        () => alphabet[Math.floor(Math.random() * alphabet.length)],
      ).join('');
      return {
        secret,
        uri: `otpauth://totp/FleetSight:${me.email}?secret=${secret}&issuer=FleetSight`,
      };
    }
    if (one === '2fa' && two === 'confirm') {
      me.twoFactor = true;
      const row = users.find((u) => u.id === me.id);
      if (row) row.twoFactor = true;
      return {
        backupCodes: Array.from(
          { length: 8 },
          () =>
            `${Math.random().toString(36).slice(2, 6)}-${Math.random().toString(36).slice(2, 6)}`,
        ),
      };
    }
    if (one === '2fa' && two === 'off') {
      me.twoFactor = false;
      const row = users.find((u) => u.id === me.id);
      if (row) row.twoFactor = false;
      return {};
    }
    return {};
  }

  return undefined;
}
