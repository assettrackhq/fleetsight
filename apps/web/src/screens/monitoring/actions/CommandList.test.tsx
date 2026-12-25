import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { CommandList, SEARCH_FROM } from './CommandList';

const menu = (saved: number, manage: boolean) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <CommandList
        saved={
          Array.from({ length: saved }, (_, i) => ({ id: `${i}`, name: `Saved ${i}` })) as never
        }
        manage={manage}
        onPick={() => {}}
      />
    </MemoryRouter>,
  );

it('says so when nothing saved fits the unit', () => {
  expect(menu(0, false)).toContain('No commands for this unit');
  expect(menu(1, false)).not.toContain('No commands');
});

it('leads to Settings only for a person who may change what is saved', () => {
  expect(menu(0, true)).toContain('href="/settings/templates/commands"');
  expect(menu(0, false)).not.toContain('Manage commands');
});

it('has a search once the list is long', () => {
  expect(menu(SEARCH_FROM, false)).not.toContain('Search commands');
  expect(menu(SEARCH_FROM + 1, false)).toContain('Search commands');
});
