import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { Me, Passkey } from '@/api';
import { browserRefusal, passkeysWork } from '@/lib/passkeys';
import { AddPasskeyDialog, PasskeyRows, passkeyAsk, RemovePasskeyDialog } from './passkeys';

const me = (twoFactor = false) => ({ id: 'u1', twoFactor }) as Me;
const phone: Passkey = {
  id: 'p1',
  name: 'My phone',
  createdAt: '2026-12-01T10:00:00.000Z',
  lastUsedAt: null,
};
const typed = { name: ' My phone ', password: 'secret', code: '' };

afterEach(() => vi.unstubAllGlobals());

it('waits for a name and a password, and for a code while two-factor is on', () => {
  expect(passkeyAsk(me(), typed)).toEqual({ name: 'My phone', proof: { password: 'secret' } });
  expect(passkeyAsk(me(), { ...typed, name: ' ' })).toBeNull();
  expect(passkeyAsk(me(), { ...typed, password: '' })).toBeNull();
  expect(passkeyAsk(me(true), typed)).toBeNull();
  expect(passkeyAsk(me(true), { ...typed, code: ' 123456 ' })).toEqual({
    name: 'My phone',
    proof: { password: 'secret', code: '123456' },
  });
});

it('asks for the code in the dialog only while two-factor is on', () => {
  const dialog = (twoFactor: boolean) =>
    renderToStaticMarkup(<AddPasskeyDialog me={me(twoFactor)} onClose={() => {}} />);
  expect(dialog(false)).not.toContain('Authenticator code');
  expect(dialog(true)).toContain('Authenticator code');
});

it('lists a passkey that was never used, with a way to remove it', () => {
  const html = renderToStaticMarkup(<PasskeyRows passkeys={[phone]} onRemove={() => {}} />);
  for (const text of ['My phone', 'Never', 'Remove']) expect(html).toContain(text);
});

it('names the passkey it removes', () => {
  const html = renderToStaticMarkup(<RemovePasskeyDialog passkey={phone} onClose={() => {}} />);
  expect(html).toContain('Remove My phone?');
});

it('says nothing of a closed browser dialog, and tells a held passkey from an unfit device', () => {
  const failed = (name: string) => browserRefusal(new DOMException('', name));
  expect(failed('NotAllowedError')).toBeNull();
  expect(failed('InvalidStateError')).toContain('already holds');
  expect(failed('ConstraintError')).toContain('cannot store');
  expect(failed('SecurityError')).toContain('Try again');
});

it('offers passkeys only on their own origin, in a browser with the JSON calls', () => {
  const origin = 'https://fleet.example.com';
  vi.stubGlobal('location', { origin });
  expect(passkeysWork(origin)).toBe(false);
  class Modern {
    static parseCreationOptionsFromJSON() {}
    static parseRequestOptionsFromJSON() {}
    toJSON() {}
  }
  vi.stubGlobal('PublicKeyCredential', Modern);
  expect(passkeysWork(origin)).toBe(true);
  expect(passkeysWork(null)).toBe(false);
  expect(passkeysWork('https://other.example.com')).toBe(false);
  vi.stubGlobal('PublicKeyCredential', class {});
  expect(passkeysWork(origin)).toBe(false);
});
