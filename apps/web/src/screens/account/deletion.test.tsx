import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Me } from '@/api';
import { accountProof, DeleteAccountDialog, DeleteAccountSection } from './deleteAccount';

const props = (twoFactor: boolean) => ({ me: { twoFactor } as Me, refresh: () => {} });

it('requires a password and, only when enabled, a six-digit authenticator code', () => {
  expect(accountProof(false, '', '')).toBeNull();
  expect(accountProof(false, 'a password', '')).toEqual({ password: 'a password' });
  expect(accountProof(true, 'a password', '')).toBeNull();
  expect(accountProof(true, 'a password', '12345678')).toBeNull();
  expect(accountProof(true, 'a password', ' 123456 ')).toEqual({
    password: 'a password',
    code: '123456',
  });
});

it('keeps account deletion behind a confirmation dialog', () => {
  expect(renderToStaticMarkup(<DeleteAccountSection {...props(false)} />)).not.toContain('<dialog');
});

it('shows the authenticator field only for an account with a second factor', () => {
  for (const enabled of [false, true]) {
    const html = renderToStaticMarkup(
      <DeleteAccountDialog {...props(enabled)} onClose={() => {}} />,
    );
    expect(html).toContain('<dialog');
    expect(html).toContain('current-password');
    expect(html).toContain('keys stay revoked even if the account is restored');
    expect(html.includes('one-time-code')).toBe(enabled);
    expect(html).toContain('type="submit"');
  }
});
