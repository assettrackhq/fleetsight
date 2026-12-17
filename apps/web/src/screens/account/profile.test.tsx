import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Me } from '@/api';
import { ProfileSection } from './profile';

const me = { id: 'u1', email: 'ada@example.com', firstName: 'Ada', lastName: 'Lovelace' } as Me;

it('shows the names as fields, the email as text and a Save that waits for a change', () => {
  const html = renderToStaticMarkup(<ProfileSection me={me} refresh={() => {}} />);
  for (const text of ['First name', 'value="Ada"', 'Last name', 'value="Lovelace"', 'Save'])
    expect(html).toContain(text);
  expect(html).toMatch(/<p[^>]*>ada@example.com<\/p>/);
  expect(html.match(/<input/g)).toHaveLength(2);
  expect(html).toMatch(/<button[^>]*disabled[^>]*>[^<]*Save/);
});
