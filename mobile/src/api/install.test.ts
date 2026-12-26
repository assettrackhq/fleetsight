import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_ORIGIN } from './fixtures';
import { addressOf } from './install';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));
vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn() }));

beforeEach(() => {
  vi.stubEnv('EXPO_PUBLIC_MOBILE_FIXTURE', '');
  vi.stubEnv('EXPO_PUBLIC_ROUTLY_URL', '');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('install transport security in a packaged production application', () => {
  it('continues to require TLS for every ordinary install', () => {
    expect(addressOf('https://fleet.example.test')).toBe('https://fleet.example.test');
    expect(() => addressOf('http://fleet.example.test')).toThrow(
      'An install address must start with https://',
    );
  });

  it('accepts only the exact reserved origin named by the hosted fixture build', () => {
    vi.stubEnv('EXPO_PUBLIC_MOBILE_FIXTURE', 'navigation');
    vi.stubEnv('EXPO_PUBLIC_ROUTLY_URL', FIXTURE_ORIGIN);
    expect(addressOf(FIXTURE_ORIGIN)).toBe(FIXTURE_ORIGIN);
    expect(() => addressOf('http://fleet.example.test')).toThrow(
      'An install address must start with https://',
    );
    expect(() => addressOf('http://routly-fixture.invalid:8080')).toThrow(
      'An install address must start with https://',
    );
  });

  it('retains the desk-only plain-http allowance for a development build', () => {
    vi.stubGlobal('__DEV__', true);
    expect(addressOf('http://localhost:5181')).toBe('http://localhost:5181');
    vi.stubEnv('EXPO_PUBLIC_MOBILE_FIXTURE', 'other');
    vi.stubEnv('EXPO_PUBLIC_ROUTLY_URL', FIXTURE_ORIGIN);
    expect(addressOf(FIXTURE_ORIGIN)).toBe(FIXTURE_ORIGIN);
  });
});
