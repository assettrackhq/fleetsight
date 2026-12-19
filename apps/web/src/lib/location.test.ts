import type { Location } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { backgroundOf, contentPathOf, isSettingsPath, keptState } from './location';

const at = (pathname: string, state: unknown = null): Location => ({
  pathname,
  search: '',
  hash: '',
  state,
  key: 'k1',
});

describe('location helpers', () => {
  it('matches Settings addresses in any letter case', () => {
    expect(isSettingsPath('/settings/account')).toBe(true);
    expect(isSettingsPath('/Settings/account')).toBe(true);
    expect(isSettingsPath('/events')).toBe(false);
  });

  it('keys a typed Settings address on the home screen behind the window', () => {
    const typed = at('/settings/account');
    expect(backgroundOf(typed).pathname).toBe('/');
    expect(contentPathOf(typed)).toBe('/');
    expect(contentPathOf(at('/settings/users'))).toBe('/');
    expect(contentPathOf(at('/settings/access', { backgroundLocation: at('/events') }))).toBe(
      '/events',
    );
    expect(contentPathOf(at('/events'))).toBe('/events');
  });

  it('opens a Settings address over the screen it was opened from', () => {
    const from = at('/log/audit');
    expect(keptState('/settings/users', undefined, from)).toEqual({ backgroundLocation: from });
    expect(keptState('/events', undefined, from)).toBeUndefined();
  });

  it('preserves the background when a query on a screen or on Settings is rewritten', () => {
    const background = at('/events');
    const inSettings = at('/settings/users', { backgroundLocation: background });
    expect(keptState({ search: '?q=ann' }, undefined, inSettings)).toEqual({
      backgroundLocation: background,
    });
    expect(keptState('?q=ann', undefined, inSettings)).toEqual({
      backgroundLocation: background,
    });
    expect(keptState('/settings/access', undefined, inSettings)).toEqual({
      backgroundLocation: background,
    });
  });
});
