// Both share dialogs open on the owner's "Shared links last", not on the server's own default.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adoptLimits } from '@/app/limits';

const answered = vi.hoisted(() => ({ settings: null as unknown }));
vi.mock('@/api', async (actual) => ({
  ...(await actual<typeof import('@/api')>()),
  useLoad: (path: string | null) => ({
    data: path === '/settings' ? answered.settings : null,
    error: null,
    loading: false,
    reload: () => {},
  }),
}));

const { ShareDialog } = await import('./video/sharing');
const { ShareScreenDialog } = await import('@/screens/dashboards/sharing');

adoptLimits({ shareDefaultDays: 7, shareMostDays: 30 } as Parameters<typeof adoptLimits>[0]);

const DIALOGS = {
  video: () => <ShareDialog item={{ id: 'c1' }} onClose={() => {}} onMade={() => {}} />,
  screen: () => (
    <ShareScreenDialog
      screen={{ id: 'd1', name: 'Fleet' }}
      over={{} as Parameters<typeof ShareScreenDialog>[0]['over']}
      onClose={() => {}}
    />
  ),
};

describe.each(Object.entries(DIALOGS))('the %s share dialog', (_, dialog) => {
  beforeEach(() => {
    answered.settings = null;
    vi.useFakeTimers({ now: new Date('2026-03-18T12:00:00Z') });
  });
  afterEach(() => void vi.useRealTimers());

  it("starts from the owner's setting", () => {
    answered.settings = { sharing: { defaultExpiryDays: 3, whoMayShare: ['owner'] } };
    expect(renderToStaticMarkup(dialog())).toContain('21 Mar 2026');
  });

  it('names no period while the setting is not known, which leaves it to the server', () => {
    expect(renderToStaticMarkup(dialog())).not.toContain('aria-label="Expires"');
  });
});
