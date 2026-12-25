import { describe, expect, test } from 'vitest';
import { aboutMetadata, contacts, DOCUMENTATION_URL, legalNotice, SUPPORT_EMAIL } from './metadata';

describe('public Help and About', () => {
  test('uses install contacts or explicitly available app fallbacks', () => {
    expect(contacts(null)).toMatchObject({
      name: 'Routly',
      email: SUPPORT_EMAIL || 'Unavailable',
      supportUrl: 'Unavailable',
    });
    expect(
      contacts({
        supportEmail: ' help@example.com ',
        supportPhone: ' +44 20 7000 0000 ',
        supportUrl: 'https://example.com/help',
      }),
    ).toMatchObject({ email: 'help@example.com', phone: '+44 20 7000 0000' });
    expect(contacts({ supportEmail: '', supportPhone: '', supportUrl: '' }).phone).toBe(
      'Unavailable',
    );
    expect(DOCUMENTATION_URL).toBe('https://github.com/assettrackhq/routly/blob/main/README.md');
  });

  test('shows actual metadata or Unavailable, never another identifier masquerading as it', () => {
    expect(aboutMetadata({ version: '0.2.2', runtimeVersion: { policy: 'appVersion' } })).toEqual([
      ['Version', '0.2.2'],
      ['Build', 'Unavailable'],
      ['Runtime policy', 'appVersion'],
    ]);
    expect(
      aboutMetadata({ version: '0.2.2', ios: { buildNumber: '7' } }, 'ios', {
        version: '0.2.3',
        build: '9',
      }),
    ).toEqual([
      ['Version', '0.2.3'],
      ['Build', '9'],
      ['Runtime policy', 'Unavailable'],
    ]);
    expect(aboutMetadata({ version: '0.2.2', ios: { buildNumber: '7' } }, 'ios')).toEqual([
      ['Version', '0.2.2'],
      ['Build', '7'],
      ['Runtime policy', 'Unavailable'],
    ]);
    expect(aboutMetadata({ version: '0.2.2', android: { versionCode: 8 } }, 'android')).toEqual([
      ['Version', '0.2.2'],
      ['Build', '8'],
      ['Runtime policy', 'Unavailable'],
    ]);
    expect(aboutMetadata(null)).toEqual([
      ['Version', 'Unavailable'],
      ['Build', 'Unavailable'],
      ['Runtime policy', 'Unavailable'],
    ]);
    expect(legalNotice(null)).toBe('Unavailable');
    expect(legalNotice({ extra: { legalNotice: 'AssetTrack HQ · Apache-2.0' } })).toBe(
      'AssetTrack HQ · Apache-2.0',
    );
  });
});
