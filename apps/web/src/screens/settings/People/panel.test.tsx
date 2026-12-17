import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { keys } from '@/mock/fixtures/access';
import { users } from '@/mock/fixtures/people';

vi.mock('@/app/appearance', async (original) => ({
  ...(await original<typeof import('@/app/appearance')>()),
  useAppearance: () => ({ density: 'comfortable' }),
}));
// useLoad reads an external store with no server snapshot, so a static render cannot run it.
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: { keys }, error: null, reload: () => {} }),
}));

import { PersonPanel } from './panel';

const render = (mayKeys: boolean) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <PersonPanel
        user={users[1] ?? users[0]!}
        self={false}
        mayRole={false}
        mayRemove={false}
        mayKeys={mayKeys}
        busy={false}
        onRole={() => {}}
        onRemove={() => {}}
        onClose={() => {}}
      />
    </MemoryRouter>,
  );

describe('PersonPanel', () => {
  it("lists the user's live keys with Revoke for someone who may revoke them", () => {
    const html = render(true);
    expect(html).toContain('API keys');
    expect(html).toContain('Claims assistant');
    expect(html).toContain('Revoke');
    expect(html).not.toContain('Old dashboard');
  });

  it('shows no keys to someone without keys.write', () => {
    const html = render(false);
    expect(html).not.toContain('API keys');
    expect(html).not.toContain('Revoke');
  });
});
