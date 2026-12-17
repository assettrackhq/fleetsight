import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { me } from '@/mock/fixtures/people';
import { m } from '@/paraglide/messages.js';
import { AppearanceSection } from './appearance';
import { NotificationsSection } from './notifications';

// The module stores have no server snapshot; a static render reads the client one.
vi.mock('react', async (actual) => ({
  ...(await actual<typeof import('react')>()),
  useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
}));

// The sample charts measure text on a canvas, which a server render has not got.
vi.mock('../settings/ChartSample.tsx', () => ({ ChartSample: () => null }));

const render = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
const props = { me, refresh: () => {} };

describe('Account sections', () => {
  it('Appearance holds the theme row', () => {
    expect(render(<AppearanceSection {...props} />)).toContain(m.settings_field_theme());
  });
  it('Notifications holds what reaches you', () => {
    expect(render(<NotificationsSection {...props} />)).toContain(
      m.settings_panel_what_reaches_you(),
    );
  });
});
