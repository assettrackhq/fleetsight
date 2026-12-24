import { PASSWORD_MIN } from '@routly/contract/plain';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Me } from '@/api';
import { PasswordDialog, PasswordSection, passwordChange, passwordProblem } from './password';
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

it('submits the current and new passwords only when the pair is valid', () => {
  expect(passwordChange('old password', 'a long password', 'a long password')).toEqual({
    current: 'old password',
    next: 'a long password',
  });
  expect(passwordChange('', 'a long password', 'a long password')).toBeNull();
  expect(passwordChange('old password', 'short', 'short')).toBeNull();
  expect(passwordChange('old password', 'a long password', 'other')).toBeNull();
});

it('offers Change password as a row, with no inline fields or Update button', () => {
  const html = renderToStaticMarkup(<PasswordSection {...props(false)} />);
  expect(html).toContain('Change password');
  expect(html).not.toContain('Update password');
  expect(html).not.toContain('Current password');
  expect(html.match(/<input/g)).toBeNull();
});

it('holds the three fields and the submit in the Change password dialog', () => {
  const html = renderToStaticMarkup(<PasswordDialog onClose={() => {}} />);
  for (const text of ['Current password', 'New password', 'Confirm password', 'Change password'])
    expect(html).toContain(text);
  expect(html).toContain('<dialog');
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

it('ties the footer button to the form, so Enter in a field submits', () => {
  const html = renderToStaticMarkup(<PasswordDialog onClose={() => {}} />);
  const id = html.match(/<form id="([^"]+)"/)?.[1];
  if (!id) throw new Error('the dialog has no named form');
  expect(html).toMatch(new RegExp(`<button type="submit"[^>]* form="${id}"`));
});
