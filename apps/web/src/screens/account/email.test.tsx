import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ApiError, type Me } from '@/api';
import { confirmProblem } from '../ConfirmEmail';
import { EmailDialog, EmailRow, emailChange } from './email';

const me = (more: { twoFactor?: boolean; mailsLinks?: boolean } = {}) =>
  ({
    id: 'u1',
    email: 'ada@example.com',
    twoFactor: more.twoFactor ?? false,
    limits: { mailsLinks: more.mailsLinks ?? true },
  }) as Me;

const typed = { email: ' new@example.com ', password: 'secret', code: '' };

it('sends the address and the password once both are typed', () => {
  expect(emailChange(me(), typed)).toEqual({ email: 'new@example.com', password: 'secret' });
  expect(emailChange(me(), { ...typed, password: '' })).toBeNull();
  expect(emailChange(me(), { ...typed, email: 'new' })).toBeNull();
  expect(emailChange(me(), { ...typed, email: 'Ada@Example.com' })).toBeNull();
});

it('waits for a six-digit code while two-factor is on', () => {
  expect(emailChange(me({ twoFactor: true }), typed)).toBeNull();
  expect(emailChange(me({ twoFactor: true }), { ...typed, code: '12345' })).toBeNull();
  expect(emailChange(me({ twoFactor: true }), { ...typed, code: '123456' })).toEqual({
    email: 'new@example.com',
    password: 'secret',
    code: '123456',
  });
});

it('asks for the code in the dialog only while two-factor is on', () => {
  const off = renderToStaticMarkup(<EmailDialog me={me()} onClose={() => {}} />);
  expect(off).toContain('New email');
  expect(off).toContain('Current password');
  expect(off).not.toContain('Authenticator code');
  const on = renderToStaticMarkup(<EmailDialog me={me({ twoFactor: true })} onClose={() => {}} />);
  expect(on).toContain('Authenticator code');
});

it('disables Change and says why on an install with no mail', () => {
  const ready = renderToStaticMarkup(<EmailRow me={me()} />);
  expect(ready).toContain('ada@example.com');
  expect(ready).not.toContain('disabled=""');
  expect(ready).not.toContain('Mail has to be set up');
  const without = renderToStaticMarkup(<EmailRow me={me({ mailsLinks: false })} />);
  expect(without).toContain('ada@example.com');
  expect(without).toMatch(/<button[^>]* disabled=""/);
  expect(without).toContain('Mail has to be set up before you can change your email.');
});

it('tells a spent link from an address taken meanwhile', () => {
  expect(confirmProblem(new ApiError(400, 'spent'))).toContain('has been used or has expired');
  expect(confirmProblem(new ApiError(409, 'taken'))).toContain('already signs in');
  expect(confirmProblem(new Error('offline'))).not.toContain('link');
});
