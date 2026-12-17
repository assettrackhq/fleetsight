import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { FormPage } from './FormPage';

const section = (id: string) => ({ id, title: id.toUpperCase(), body: <p>{id}</p> });

const draw = (ids: string[], at = '/account') =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[at]}>
      <FormPage sections={ids.map(section)} />
    </MemoryRouter>,
  );

it('draws two sections in a plain centred column with no outline', () => {
  const html = draw(['a', 'b']);
  expect(html).not.toContain('<nav');
  // The outline's grid would keep an empty right column and push the column off centre.
  expect(html).not.toContain('grid-cols');
  expect(html).toContain('max-w-[720px]');
  expect(html).toContain('mx-auto');
  expect(html).toContain('id="a"');
  expect(html).toContain('id="b"');
});

it('outlines three sections and marks the first before any scroll', () => {
  const html = draw(['a', 'b', 'c']);
  expect(html).toContain('<nav');
  expect(html).toContain('grid-cols');
  for (const id of ['a', 'b', 'c']) expect(html).toContain(`href="#${id}"`);
  expect(html).toMatch(/<a[^>]*href="#a"[^>]*aria-current="true"/);
  expect(html.match(/aria-current/g)).toHaveLength(1);
});

it('marks the section the address asks for', () => {
  const html = draw(['a', 'b', 'c'], '/account#b');
  expect(html).toMatch(/<a[^>]*href="#b"[^>]*aria-current="true"/);
  expect(html.match(/aria-current/g)).toHaveLength(1);
});

it('keeps the outline sticky and off small screens', () => {
  const html = draw(['a', 'b', 'c']);
  const nav = html.slice(html.indexOf('<nav'), html.indexOf('>', html.indexOf('<nav')));
  expect(nav).toContain('hidden');
  expect(nav).toContain('lg:block');
  expect(nav).toContain('sticky');
});

it('draws the page when the address carries a malformed escape', () => {
  const html = draw(['a', 'b', 'c'], '/account#%E0%A4%A');
  expect(html).toMatch(/<a[^>]*href="#a"[^>]*aria-current="true"/);
});
