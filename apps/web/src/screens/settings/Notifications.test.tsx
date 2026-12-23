import { PLAIN_NOTIFYING } from '@routly/contract/plain';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { settings } from '@/mock/handle/settings';

vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: settings, error: null, loading: false, reload: () => {} }),
}));

vi.mock('@/app/notifying', async (original) => {
  const actual = await original<typeof import('@/app/notifying')>();
  const want = { ...PLAIN_NOTIFYING, desktop: true };
  actual.adoptNotifying(want);
  return {
    ...actual,
    useNotifying: () => want,
    notifyPermission: () => 'granted',
  };
});

vi.mock('@/app/push', () => ({
  pushSupported: () => false,
  startPush: async () => {},
  stopPush: async () => {},
  usePushing: () => false,
}));

vi.mock('@/domain/unitGroups', () => ({
  useUnitGroups: () => ({ groups: [], error: null, reload: () => {} }),
}));

import { NotificationRows } from './Notifications';

it('shows the notification rows with no email choice and no Reset row', () => {
  const html = renderToStaticMarkup(<NotificationRows />);
  expect(html).not.toContain('Reset');
  expect(html).toContain('In this browser');
  expect(html).toContain('Quiet hours');
  expect(html).not.toContain('By email');
  expect(html).not.toContain('Digest');
});
