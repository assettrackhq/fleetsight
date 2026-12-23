import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { Me, Passkey } from '@/api';
import { browserRefusal, passkeysWork } from '@/lib/passkeys';
import {
  AddPasskeyDialog,
  PasskeyRows,
  PasskeysSection,
  passkeyAsk,
  RemovePasskeyDialog,
  removalProof,
} from './passkeys';

const answers = vi.hoisted(() => ({ passkeys: [] as unknown[] }));
// An install whose origin takes no passkeys. useLoad itself does not render without a page.
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: (path: string) => ({
    data: path === '/brand' ? { passkeyOrigin: null } : { passkeys: answers.passkeys },
    error: null,
    loading: false,
    reload: () => {},
  }),
}));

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

it('removes a passkey for a password or a code, either one alone', () => {
  const none = { password: '', code: '' };
  expect(removalProof(me(true), none)).toBeNull();
  expect(removalProof(me(true), { ...none, code: ' 123456 ' })).toEqual({ code: '123456' });
  expect(removalProof(me(true), { ...none, code: '123' })).toBeNull();
  expect(removalProof(me(true), { ...none, password: 'secret' })).toEqual({ password: 'secret' });
  expect(removalProof(me(), { ...none, password: 'secret' })).toEqual({ password: 'secret' });
});

it('names the passkey it removes, and takes a code only while two-factor is on', () => {
  const dialog = (twoFactor: boolean) =>
    renderToStaticMarkup(
      <RemovePasskeyDialog me={me(twoFactor)} passkey={phone} onClose={() => {}} />,
    );
  expect(dialog(false)).toContain('Remove My phone?');
  expect(dialog(false)).not.toContain('Authenticator code');
  expect(dialog(true)).toContain('Authenticator code');
  expect(dialog(true)).toContain('Enter your password or an authenticator code.');
});

it('keeps the list and Remove, without Add, where no passkey can be made', () => {
  const section = () => renderToStaticMarkup(<PasskeysSection me={me()} refresh={() => {}} />);
  answers.passkeys = [phone];
  expect(section()).toContain('My phone');
  expect(section()).toContain('Remove');
  expect(section()).not.toContain('Add passkey');
  answers.passkeys = [];
  expect(section()).toBe('');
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
