import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { SectionHead } from './SectionHead';

const html = (path: string, actions?: string) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <SectionHead actions={actions} />
    </MemoryRouter>,
  );

describe('SectionHead', () => {
  it('names the section the address opens from the left list', () => {
    expect(html('/settings/account')).toContain('Account');
    expect(html('/settings/general')).toContain('General');
    expect(html('/settings/users')).toContain('Users');
    expect(html('/settings/templates/alerts')).toContain('Alerts');
  });

  it('puts the section actions on the right, only when it has some', () => {
    expect(html('/settings/users', 'Invite someone')).toContain('Invite someone');
    expect(html('/settings/users')).not.toContain('ml-auto');
  });
});
