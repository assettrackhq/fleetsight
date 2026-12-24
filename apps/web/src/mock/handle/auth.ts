import { keyCeiling, measurementOf } from '@routly/contract/plain';
import { keys, me, users } from '../fixtures';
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
    if (one === 'measurement' && method === 'PUT') {
      me.measurement = measurementOf(body);
      return { ok: true };
    }
    if (one === 'profile' && method === 'PUT') {
      const firstName = String(body.firstName ?? '').trim();
      const lastName = String(body.lastName ?? '').trim();
      Object.assign(me, { firstName, lastName, name: `${firstName} ${lastName}` });
      const row = users.find((u) => u.id === me.id);
      if (row) row.name = me.name;
      return me;
    }
    if (one === 'keys') return ownKeys(method, two, body);
    if (one === 'passkeys') return { passkeys: [] };
    if (one === '2fa' && two === 'start') {
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
      const secret = Array.from(
        { length: 32 },
        () => alphabet[Math.floor(Math.random() * alphabet.length)],
      ).join('');
      return {
        secret,
        uri: `otpauth://totp/Routly:${me.email}?secret=${secret}&issuer=Routly`,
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

/// The signed-in person's own keys: the same rows Settings lists, filtered to theirs.
function ownKeys(method: string, id: string | undefined, body: Body): unknown {
  if (method === 'POST') {
    const made = {
      id: `k${keys.length + 1}`,
      name: String(body.name ?? 'Key'),
      role: me.role,
      prefix: 'fsk_9d3f',
      ownerId: me.id,
      ownerName: me.name,
      createdBy: me.name,
      createdAt: new Date().toISOString(),
      actions: keyCeiling(me.role),
      expiresAt: null,
      lastUsedAt: null,
      revokedAt: null,
      ranges: [],
      countries: [],
    };
    keys.push(made);
    return { ...made, secret: 'fsk_9d3f8a2b7c41e60d59f3a8b2c7d14e05' };
  }
  if (id) {
    const key = keys.find((k) => k.id === id && k.ownerId === me.id);
    if (!key) {
      return new Response(JSON.stringify({ error: 'no such key' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (method === 'PATCH') return Object.assign(key, body);
    key.revokedAt ??= new Date().toISOString();
    return key;
  }
  return {
    keys: keys.filter((k) => k.ownerId === me.id && !k.revokedAt),
    countryAttribution: true,
  };
}
