import { describe, expect, it } from 'vitest';
import config from '../app.config';

describe('the native Keychain container', () => {
  it('declares an application-owned group for the unsigned ad-hoc simulator identity', () => {
    expect(config.ios?.entitlements?.['keychain-access-groups']).toEqual([
      '$(AppIdentifierPrefix)app.routly.mobile',
    ]);
  });
});
