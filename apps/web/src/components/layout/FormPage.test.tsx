import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { FormPage, nearest } from './FormPage';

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

it('marks the section crossing the top, not a nearer top that is still off screen', () => {
  // A tall section from -1500 to 900 fills the 0-800 view; the next starts below it, unseen,
  // though its top is nearer the line than the tall one's.
  const tall = [
    { id: 'a', top: -2000, bottom: -1512 },
    { id: 'b', top: -1500, bottom: 900 },
    { id: 'c', top: 912, bottom: 1300 },
  ];
  expect(nearest(tall, 0, 800)).toBe('b');
  // In the gap between two sections, the one whose top is nearest wins among those in view.
  const gap = [
    { id: 'a', top: -300, bottom: -6 },
    { id: 'b', top: 6, bottom: 400 },
    { id: 'c', top: 412, bottom: 900 },
  ];
  expect(nearest(gap, 0, 800)).toBe('b');
  expect(nearest([], 0, 800)).toBeUndefined();
});
