import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ActingBanner } from './ActingBanner';

const acting = { name: 'Ivan Integrator', until: '2026-12-10T12:00:00.000Z', readOnly: true };

it('names both people and says a read-only session is read-only', () => {
  const html = renderToStaticMarkup(
    <ActingBanner name="Olga Owner" acting={acting} onExit={() => {}} />,
  );
  expect(html).toContain('Olga Owner');
  expect(html).toContain('Ivan Integrator');
  expect(html).toContain('read only');
  expect(html).toContain('<button');
});

it('says nothing about read-only when the session may write', () => {
  const html = renderToStaticMarkup(
    <ActingBanner name="Olga Owner" acting={{ ...acting, readOnly: false }} onExit={() => {}} />,
  );
  expect(html).not.toContain('read only');
});
