import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Me } from '@/api';
import { nextProfile, ProfileSection } from './profile';

const me = {
  id: 'u1',
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  limits: { mailsLinks: true },
} as Me;
const names = { firstName: 'Ada', lastName: 'Lovelace' };

it('shows the names as dialog rows, the email as text and no Save button', () => {
  const html = renderToStaticMarkup(<ProfileSection me={me} refresh={() => {}} />);
  for (const text of ['First name', 'Ada', 'Last name', 'Lovelace']) expect(html).toContain(text);
  expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>.*First name.*Ada/);
  expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>.*Last name.*Lovelace/);
  expect(html).not.toContain('<input');
  expect(html).toMatch(/<span[^>]*>ada@example.com<\/span>/);
  expect(html).not.toContain('Save');
});

it('sends both current names when either field is committed', () => {
  expect(nextProfile(names, 'firstName', ' Grace ')).toEqual({
    firstName: 'Grace',
    lastName: 'Lovelace',
  });
  expect(nextProfile(names, 'lastName', '')).toEqual({ firstName: 'Ada', lastName: '' });
  expect(nextProfile(names, 'lastName', 'Lovelace')).toBeNull();
});

it('does not send a blank first name, so the row reverts', () => {
  expect(nextProfile(names, 'firstName', '   ')).toBeNull();
});
