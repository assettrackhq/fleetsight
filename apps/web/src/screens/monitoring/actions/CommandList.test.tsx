import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CommandList, SEARCH_FROM } from './CommandList';

const menu = (saved: number) =>
  renderToStaticMarkup(
    <CommandList
      saved={Array.from({ length: saved }, (_, i) => ({ id: `${i}`, name: `Saved ${i}` })) as never}
      verb="Send"
      onPick={() => {}}
    />,
  );

it('says so when nothing saved fits the unit', () => {
  expect(menu(0)).toContain('No commands for this unit');
  expect(menu(1)).not.toContain('No commands');
});

it('names each row’s button with its command and verb', () => {
  const html = menu(2);
  expect(html.match(/<button/g)).toHaveLength(2);
  expect(html).toContain('aria-label="Saved 0 — Send"');
  expect(html).toContain('aria-label="Saved 1 — Send"');
});

it('has a search once the list is long', () => {
  expect(menu(SEARCH_FROM)).not.toContain('Search commands');
  expect(menu(SEARCH_FROM + 1)).toContain('Search commands');
});
