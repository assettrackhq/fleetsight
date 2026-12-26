import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { ClipStack } from '@/components/icons';
import { unit } from '@/mock/fixtures/units';
import { Worklist } from './Worklist';

const icon = renderToStaticMarkup(<ClipStack className="size-3" />);

const list = (openEvents: number, bare = false) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <Worklist
        units={[unit('v1', 'Van 1', 'AB 1', 'moving', { openEvents })]}
        chosen={null}
        onPick={() => {}}
        bare={bare}
      />
    </MemoryRouter>,
  );

it('says how many tasks are open, with the icon Tasks has, and nothing at none', () => {
  const three = list(3);
  expect(three).toContain('aria-label="3 open tasks"');
  expect(three).toContain('title="3 open tasks"');
  expect(three).toContain(`${icon}3<`);
  expect(list(1)).toContain('aria-label="1 open task"');
  for (const none of [list(0), list(3, true)]) {
    expect(none).not.toContain('open task');
    expect(none).not.toContain(icon);
  }
});
