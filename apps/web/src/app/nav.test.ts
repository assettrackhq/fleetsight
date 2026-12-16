import { describe, expect, it } from 'vitest';
import type { Me, Unit } from '@/api';
import { me } from '@/mock/fixtures/people';
import { hitsFor, NAV, SETTINGS, screenName, subLinks } from './nav';

const owner: Me = {
  id: 'p1',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  twoFactor: false,
  appearance: null,
  notifying: null,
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

  it('leaves out a page the role may not open', () => {
    const labels = (me: Me) => subLinks(SETTINGS, '/settings', me).map((tab) => tab.label);
    expect(labels(owner)).toContain('Audit');
    expect(labels(viewer)).not.toContain('Audit');
  });
});

describe('hitsFor', () => {
  it('lists every screen, and no unit, until something is typed', () => {
    const hits = hitsFor('', [unit], owner);
    expect(hits.every((hit) => hit.group === 'Screens')).toBe(true);
    expect(hits.map((hit) => hit.label)).toContain('Video');
    // A tab of a tabbed screen is a screen of its own here, or the palette cannot land on it.
    expect(hits.map((hit) => hit.label)).toContain('Media library');
    expect(hits.find((hit) => hit.label === 'Requests')?.to).toBe('/video/requests');
  });

  it('keeps a tabbed screen out of the sidebar rows, where its tabs stand in for it', () => {
    const video = NAV.find((item) => item.to === '/video/library');
    expect(video && subLinks(video, '/video/library', owner)).toEqual([]);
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
    expect(screenName('/settings')).toBe('Install');
    expect(screenName('/settings/email')).toBe('Email');
    expect(screenName('/settings/people/p1')).toBe('People');
    expect(screenName('/objects/zones')).toBe('Zones');
    expect(screenName('/objects/drivers/d1')).toBe('Drivers');
  });

  it('names nothing for a path no screen holds', () => {
    expect(screenName('/nowhere')).toBeUndefined();
  });
});
