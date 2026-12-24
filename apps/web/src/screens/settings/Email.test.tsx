import { DEFAULT_LETTERS } from '@routly/contract/plain';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => ({ data: null as unknown }));

vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: loaded.data, error: null, loading: false, reload: () => {} }),
}));

vi.mock('./Shell', async () => {
  const { me } = await import('@/mock/fixtures/people');
  return { useMe: () => me };
});

import { settings } from '@/mock/handle/settings';
import { EmailSettings } from './Email';

loaded.data = {
  ...settings,
  letters: {
    ...DEFAULT_LETTERS,
    singleButton: 'Custom button',
  },
};

it('shows only what an alert letter uses, with no Reset button', () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <EmailSettings />
    </MemoryRouter>,
  );
  expect(html).not.toContain('Reset');
  expect(html).toContain('Names in letters');
  expect(html).toContain('Custom button');
  for (const gone of ['Digest', 'Send this letter', 'Show the button', 'Heading', '{unit}'])
    expect(html).not.toContain(gone);
});
