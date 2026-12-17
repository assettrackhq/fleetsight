import { PASSWORD_MIN } from '@fleetsight/contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Me } from '@/api';
import { PasswordSection, passwordProblem } from './password';
import { TwoFactorSection } from './twoFactor';

const me = (twoFactor: boolean) => ({ id: 'u1', twoFactor }) as Me;
const props = (twoFactor: boolean) => ({ me: me(twoFactor), refresh: () => {} });

it('names a mismatch, a short password and a good pair', () => {
  expect(passwordProblem('a long password', 'other')).toBe('Passwords do not match.');
  expect(passwordProblem('x'.repeat(PASSWORD_MIN - 1), 'x'.repeat(PASSWORD_MIN - 1))).toBe(
    `At least ${PASSWORD_MIN} characters.`,
  );
  expect(passwordProblem('a long password', 'a long password')).toBeNull();
});

it('draws the password form', () => {
  const html = renderToStaticMarkup(<PasswordSection {...props(false)} />);
  for (const text of ['Current password', 'New password', 'Confirm password', 'Update password'])
    expect(html).toContain(text);
});

it('offers to turn two-factor on while it is off', () => {
  const html = renderToStaticMarkup(<TwoFactorSection {...props(false)} />);
  expect(html).toContain('Off');
  expect(html).toContain('Turn on');
});

it('offers to turn it off while it is on', () => {
  const html = renderToStaticMarkup(<TwoFactorSection {...props(true)} />);
  expect(html).toContain('On');
  expect(html).toContain('Turn off');
});
