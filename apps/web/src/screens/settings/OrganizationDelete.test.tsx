import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { settings } from '@/mock/handle/settings';
import { GeneralForm } from './General';
import { OrganizationDelete, organizationNameMatches } from './OrganizationDelete';

it('is unavailable with the number of units and offers no action to a non-owner', () => {
  const one = renderToStaticMarkup(
    <OrganizationDelete name="Acme" units={1} mayDelete={false} onDelete={vi.fn()} />,
  );
  expect(one).toContain('Delete the 1 remaining unit first');
  expect(one).toContain('disabled');
  expect(one).not.toContain('Type ');
  const two = renderToStaticMarkup(
    <OrganizationDelete name="Acme" units={2} mayDelete onDelete={vi.fn()} />,
  );
  expect(two).toContain('Delete the 2 remaining units first');
  const general = renderToStaticMarkup(
    <MemoryRouter>
      <GeneralForm
        data={{ ...settings, unitsLeft: 0 }}
        mayWrite={false}
        mayDeleteOrganization={false}
        keep={async () => true}
        rename={async () => true}
      />
    </MemoryRouter>,
  );
  expect(general).not.toContain('Delete organization');
});

it('confirms only when the organization name was typed exactly', () => {
  expect(organizationNameMatches('Acme Fleet', '')).toBe(false);
  expect(organizationNameMatches('Acme Fleet', 'Acme')).toBe(false);
  expect(organizationNameMatches('Acme Fleet', ' Acme Fleet ')).toBe(false);
  expect(organizationNameMatches('Acme Fleet', 'acme fleet')).toBe(false);
  expect(organizationNameMatches('Acme Fleet', 'Acme Fleet')).toBe(true);
});
