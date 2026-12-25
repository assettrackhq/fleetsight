import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Me } from '@/api';
import { me } from '@/mock/fixtures/people';
import { ObjectsShell } from './Shell';

// A server render runs no effects, so the redirect is read off what Navigate was handed.
vi.mock('react-router-dom', async (actual) => ({
  ...(await actual<typeof import('react-router-dom')>()),
  Navigate: ({ to }: { to: string | { pathname: string; search: string } }) => (
    <output>{typeof to === 'string' ? to : `${to.pathname}${to.search}`}</output>
  ),
}));

const owner = me;
const viewer: Me = { ...me, role: 'viewer' };

const shell = (who: Me, at: string) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[at]}>
      <ObjectsShell me={who} />
    </MemoryRouter>,
  );

describe('ObjectsShell', () => {
  it('shows the Views tab to a writer and hides it from a viewer', () => {
    expect(shell(owner, '/objects/units')).toContain('Views');
    expect(shell(viewer, '/objects/units')).not.toContain('Views');
  });

  it('sends a viewer who types the views address back to Units', () => {
    expect(shell(viewer, '/objects/units/views')).toContain('<output>/objects/units</output>');
    expect(shell(owner, '/objects/units/views')).not.toContain('<output>');
  });

  it('shows the Drivers and Driver groups tabs to the same roles that may read drivers', () => {
    expect(shell(owner, '/objects/drivers/groups')).toContain('Driver groups');
    expect(shell(owner, '/objects/drivers')).toContain('Driver groups');
    expect(shell(viewer, '/objects/drivers/groups')).toContain('<output>/objects/units</output>');
  });

  it('gates the views address whatever its letter case', () => {
    expect(shell(viewer, '/objects/units/Views')).toContain('<output>/objects/units</output>');
    expect(shell(owner, '/objects/units/Views')).not.toContain('<output>');
  });
});
