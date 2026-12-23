import { describe, expect, it, vi } from 'vitest';
import type { Me, Unit } from '@/api';
import { FLEET_PAGES } from '@/app/extensions';
import { me } from '@/mock/fixtures/people';
import {
  hitsFor,
  LOG,
  landing,
  NAV,
  OBJECTS,
  SETTINGS_SECTIONS,
  screenName,
  settingsListFor,
  settingsSectionOf,
  settingsSectionsFor,
  subLinks,
} from './nav';

const owner: Me = {
  id: 'p1',
  email: 'owner@example.com',
  name: 'Owner',
  firstName: 'Owner',
  lastName: '',
  role: 'owner',
  twoFactor: false,
  appearance: null,
  measurement: me.measurement,
  notifying: null,
  readerTimezone: me.readerTimezone,
  organizationTimezone: me.organizationTimezone,
  limits: me.limits,
};
const viewer: Me = { ...owner, id: 'p2', role: 'viewer' };

// Only the four fields the search reads; the rest never reaches it.
const unit = { id: 'u1', name: 'Van one', plate: 'ABC 123', ident: '8611' } as Unit;

const reports = NAV.find((item) => item.to === '/reports');
if (!reports) throw new Error('Reports is gone from the navigation');

describe('subLinks', () => {
  it('lists nothing under Reports, which is one list of templates', () => {
    expect(subLinks(reports, '/reports', owner)).toEqual([]);
  });

  it('lists the objects pages with Units first', () => {
    expect(subLinks(OBJECTS, '/objects', owner).map((tab) => tab.label)).toEqual([
      'Units',
      'Drivers',
      'Zones',
      'Tachograph',
    ]);
    expect(subLinks(OBJECTS, '/objects', viewer).map((tab) => tab.label)).toEqual([
      'Units',
      'Zones',
    ]);
  });

  it('lists the log pages, gating the audit to those who may read it', () => {
    expect(subLinks(LOG, '/log', owner).map((tab) => tab.label)).toEqual([
      'Audit',
      'API requests',
      'Alerts',
      'Video requests',
    ]);
    expect(subLinks(LOG, '/log', viewer).map((tab) => tab.label)).toEqual([
      'Alerts',
      'Video requests',
    ]);
  });

  it('adds no page of an embedding app in core', () => {
    expect(FLEET_PAGES).toHaveLength(0);
  });

  it('leaves Settings out of the sidebar: the modal lists its sections instead', () => {
    expect(NAV.some((item) => item.to === '/settings')).toBe(false);
    expect(NAV.at(-1)?.to).toBe('/log/audit');
  });
});

describe('SETTINGS_SECTIONS', () => {
  it('draws the three groups in order, with disabled rows marked', () => {
    const rows = SETTINGS_SECTIONS.map((s) => ({
      label: s.label,
      group: s.group,
      disabled: s.disabled,
    }));
    expect(rows.filter((r) => r.group === 'You').map((r) => r.label)).toEqual([
      'Account',
      'Measurement',
      'Appearance',
      'Notifications',
    ]);
    expect(rows.filter((r) => r.group === 'Organization').map((r) => r.label)).toEqual([
      'General',
      'Users',
      'Access',
      'Email',
      'Trash',
    ]);
    expect(rows.filter((r) => r.group === 'Templates').map((r) => r.label)).toEqual([
      'Sensors',
      'Alerts',
      'Commands',
    ]);
    expect(SETTINGS_SECTIONS.filter((s) => s.disabled).map((s) => s.label)).toEqual(['Commands']);
  });

  it('gates Access, Email and Alerts as their pages were gated', () => {
    const access = SETTINGS_SECTIONS.find((s) => s.to === '/settings/access');
    const email = SETTINGS_SECTIONS.find((s) => s.to === '/settings/email');
    const alerts = SETTINGS_SECTIONS.find((s) => s.to === '/settings/templates/alerts');
    expect(access?.may).toBe('keys.write');
    expect(email?.may).toBe('settings.write');
    expect(alerts?.may).toBe('alerts.read');
  });

  it('hides the rows a role may not open and filters the rest by label', () => {
    expect(settingsSectionsFor(viewer).map((s) => s.label)).not.toContain('Access');
    expect(settingsSectionsFor(viewer).map((s) => s.label)).not.toContain('Email');
    expect(settingsSectionsFor(viewer).map((s) => s.label)).toContain('Alerts');
    expect(settingsSectionsFor(owner, '  MAIL ').map((s) => s.label)).toEqual(['Email']);
    expect(settingsSectionsFor(owner, 'nowhere')).toEqual([]);
  });

  it('puts one divider between visible groups and none where a search empties a group', () => {
    const all = settingsListFor(owner);
    expect(all[0]?.divider).toBe(false);
    expect(all.map((r) => r.divider)).toEqual([
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      true,
      false,
      false,
    ]);

    const middle = settingsListFor(owner, 'o');
    expect(middle.map((r) => r.section.label)).toEqual([
      'Account',
      'Notifications',
      'Sensors',
      'Commands',
    ]);
    expect(middle.map((r) => r.divider)).toEqual([false, false, true, false]);

    const one = settingsListFor(owner, 'mail');
    expect(one.map((r) => r.section.label)).toEqual(['Email']);
    expect(one.map((r) => r.divider)).toEqual([false]);
    expect(settingsListFor(owner, 'nowhere')).toEqual([]);
  });

  it('puts an embedding app page in the Organization group, gated as it asks', async () => {
    vi.resetModules();
    vi.doMock('@/app/extensions', () => ({
      FLEET_PAGES: [
        {
          path: 'billing',
          label: 'Billing',
          may: 'settings.write',
          screen: () => Promise.resolve({ default: () => null }),
        },
      ],
    }));
    const nav = await import('./nav');
    const billing = nav.SETTINGS_SECTIONS.find((s) => s.to === '/settings/billing');
    expect(billing).toMatchObject({ label: 'Billing', may: 'settings.write' });
    const organization = nav.SETTINGS_SECTIONS.filter((s) => s.group === billing?.group).map(
      (s) => s.label,
    );
    expect(organization).toEqual(['General', 'Users', 'Access', 'Email', 'Trash', 'Billing']);
    vi.doUnmock('@/app/extensions');
  });
});

describe('settingsSectionOf', () => {
  it('opens /settings on Account, and an unknown or moved address too', () => {
    expect(settingsSectionOf('/settings').to).toBe('/settings/account');
    expect(settingsSectionOf('/settings/account').to).toBe('/settings/account');
    expect(settingsSectionOf('/settings/email').to).toBe('/settings/email');
    expect(settingsSectionOf('/settings/nowhere').to).toBe('/settings/account');
  });

  it('matches an address whatever its letter case, as the router does', () => {
    expect(settingsSectionOf('/settings/Access').to).toBe('/settings/access');
    expect(settingsSectionOf('/settings/EMAIL').to).toBe('/settings/email');
  });

  it('names each section, the nested templates included', () => {
    expect(settingsSectionOf('/settings/general').label).toBe('General');
    expect(settingsSectionOf('/settings/users').label).toBe('Users');
    expect(settingsSectionOf('/settings/access').label).toBe('Access');
    expect(settingsSectionOf('/settings/email').label).toBe('Email');
    expect(settingsSectionOf('/settings/appearance').label).toBe('Appearance');
    expect(settingsSectionOf('/settings/templates/sensors').label).toBe('Sensors');
    expect(settingsSectionOf('/settings/templates/alerts').label).toBe('Alerts');
  });

  it('keeps the item addresses of the template editors under their section', () => {
    for (const path of [
      '/settings/templates/alerts/new',
      '/settings/templates/alerts/a1',
      '/settings/templates/sensors/new',
      '/settings/templates/sensors/t1',
    ])
      expect(settingsSectionOf(path).to).toBe(path.slice(0, path.lastIndexOf('/')));
    expect(settingsSectionOf('/settings/templates/alerts/new').label).toBe('Alerts');
    expect(settingsSectionOf('/settings/templates/sensors/t1').label).toBe('Sensors');
  });

  it('never selects a disabled section', () => {
    for (const s of SETTINGS_SECTIONS.filter((x) => x.disabled)) {
      expect(settingsSectionOf(s.to).to).not.toBe(s.to);
    }
  });
});

describe('landing', () => {
  it('opens a section on its first page when the role may open it', () => {
    expect(landing(LOG, owner)).toBe('/log/audit');
    expect(landing(OBJECTS, owner)).toBe('/objects/units');
  });

  it('opens Log on the first page a role without audit.read may open', () => {
    expect(landing(LOG, viewer)).toBe('/log/alerts');
  });

  it('falls back to the section address when it has no pages', () => {
    expect(landing(reports, viewer)).toBe('/reports');
  });
});

describe('hitsFor', () => {
  it('lists every screen, and no unit, until something is typed', () => {
    const hits = hitsFor('', [unit], owner);
    expect(hits.every((hit) => hit.group === 'Screens')).toBe(true);
    expect(hits.map((hit) => hit.label)).toContain('Video');
    // A page of a section is a screen of its own here, or the palette cannot land on it.
    expect(hits.find((hit) => hit.label === 'Video requests')?.to).toBe('/log/video-requests');
  });

  it('finds a unit by plate or device number, ahead of the screens', () => {
    expect(hitsFor('abc 1', [unit], owner)[0]).toMatchObject({ label: 'Van one', to: '/?unit=u1' });
    expect(hitsFor('8611', [unit], owner)[0]?.group).toBe('Units');
  });

  it('hides a role-gated screen from someone who cannot open it', () => {
    expect(hitsFor('audit', [unit], owner)).toHaveLength(1);
    expect(hitsFor('audit', [unit], viewer)).toHaveLength(0);
  });
});

describe('screenName', () => {
  it('names the most specific screen a path is on', () => {
    expect(screenName('/')).toBe('Monitoring');
    expect(screenName('/units/u1')).toBe('Monitoring');
    expect(screenName('/settings')).toBe('Account');
    expect(screenName('/settings/account')).toBe('Account');
    expect(screenName('/settings/appearance')).toBe('Appearance');
    expect(screenName('/settings/email')).toBe('Email');
    expect(screenName('/settings/templates/alerts')).toBe('Alerts');
    expect(screenName('/settings/templates/alerts/new')).toBe('Alerts');
    expect(screenName('/settings/templates/sensors/t1')).toBe('Sensors');
    expect(screenName('/settings/users/p1')).toBe('Users');
    expect(screenName('/objects/units')).toBe('Units');
    expect(screenName('/objects/zones')).toBe('Zones');
    expect(screenName('/objects/drivers/d1')).toBe('Drivers');
    expect(screenName('/log/audit')).toBe('Audit');
    expect(screenName('/log/alerts')).toBe('Alerts');
    expect(screenName('/log/video-requests')).toBe('Video requests');
  });

  it('names a disabled or unknown settings address as Account', () => {
    expect(screenName('/settings/commands')).toBe('Account');
    expect(screenName('/settings/nowhere')).toBe('Account');
  });

  it('names a Settings address whatever its letter case', () => {
    expect(screenName('/Settings/account')).toBe('Account');
    expect(screenName('/Settings/Users')).toBe('Users');
  });

  it('names nothing for a path no screen holds', () => {
    expect(screenName('/nowhere')).toBeUndefined();
    expect(screenName('/account')).toBeUndefined();
  });
});
