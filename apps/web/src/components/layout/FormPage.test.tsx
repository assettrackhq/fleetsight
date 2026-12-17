import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FormPage } from './FormPage';

const section = (id: string) => ({ id, title: id.toUpperCase(), body: <p>{id}</p> });

it('draws two sections in the centred column with no outline', () => {
  const html = renderToStaticMarkup(<FormPage sections={[section('a'), section('b')]} />);
  expect(html).not.toContain('<nav');
  expect(html).toContain('max-w-[720px]');
  expect(html).toContain('id="a"');
  expect(html).toContain('id="b"');
});

it('outlines three sections and marks the first before any scroll', () => {
  const html = renderToStaticMarkup(
    <FormPage sections={[section('a'), section('b'), section('c')]} />,
  );
  expect(html).toContain('<nav');
  for (const id of ['a', 'b', 'c']) expect(html).toContain(`href="#${id}"`);
  expect(html).toMatch(
    /<a[^>]*href="#a"[^>]*aria-current="true"|<a[^>]*aria-current="true"[^>]*href="#a"/,
  );
  expect(html.match(/aria-current/g)).toHaveLength(1);
});

it('keeps the outline sticky and off small screens', () => {
  const html = renderToStaticMarkup(
    <FormPage sections={[section('a'), section('b'), section('c')]} />,
  );
  const nav = html.slice(html.indexOf('<nav'), html.indexOf('>', html.indexOf('<nav')));
  expect(nav).toContain('hidden');
  expect(nav).toContain('lg:block');
  expect(nav).toContain('sticky');
});
