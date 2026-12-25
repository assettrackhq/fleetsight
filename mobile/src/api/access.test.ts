import { describe, expect, it, vi } from 'vitest';
import {
  ACCESS_ERROR,
  type AccessReading,
  accessDecision,
  asAllowed,
  can,
  permissions,
} from './access';
import { ACCESS_FIXTURES, accessFixture } from './access.fixtures';
import { ACTIONS, ROLES } from './schema';

const fixture = accessFixture;

vi.mock('./hooks', () => ({ useLoad: vi.fn() }));

const reading = (change: Partial<AccessReading>): AccessReading => ({
  data: null,
  error: null,
  loading: false,
  ...change,
});

describe('action access', () => {
  it('covers all generated roles and answers only from allowed membership', () => {
    expect(Object.keys(ACCESS_FIXTURES).sort()).toEqual([...ROLES].sort());
    expect(can(ACCESS_FIXTURES.owner)('media.delete')).toBe(true);
    expect(can(ACCESS_FIXTURES.operator)('media.delete')).toBe(false);
    expect(can(ACCESS_FIXTURES.viewer)('card.write')).toBe(false);
    expect(can(ACCESS_FIXTURES.viewer)('drivers.read')).toBe(false);
    expect(can(fixture('viewer', ['media.delete']))('media.delete')).toBe(true);
    expect(can(null)('media.delete')).toBe(false);
  });

  it('rejects malformed answers and unknown roles or actions', () => {
    expect(asAllowed(ACCESS_FIXTURES.owner)).toEqual(ACCESS_FIXTURES.owner);
    expect(asAllowed({ ...ACCESS_FIXTURES.owner, role: 'root' })).toBeNull();
    expect(asAllowed({ role: 'owner', actions: ['not.an-action'], allowed: [] })).toBeNull();
    expect(asAllowed({ role: 'owner', actions: ACTIONS, allowed: ['media.delete'] })).toEqual(
      fixture('owner', ['media.delete']),
    );
    expect(asAllowed({ ...ACCESS_FIXTURES.owner, extra: true })).toBeNull();
    expect(asAllowed(null)).toBeNull();
  });

  it('denies while loading, failed, malformed, or holding a stale answer', () => {
    const loading = permissions(reading({ loading: true }));
    expect(loading.can('media.delete')).toBe(false);
    expect(
      permissions(reading({ data: ACCESS_FIXTURES.owner, loading: true })).can('media.delete'),
    ).toBe(false);
    expect(accessDecision(loading, 'media.delete')).toEqual({
      state: 'loading',
      message: null,
    });

    const stale = permissions(reading({ data: ACCESS_FIXTURES.owner, error: 'Offline.' }));
    expect(stale.can('media.delete')).toBe(false);
    expect(stale.answer).toBeNull();
    expect(stale.error).toBe(`${ACCESS_ERROR} Offline.`);
    expect(accessDecision(stale, 'media.delete').state).toBe('unavailable');

    const malformed = permissions(reading({ data: { role: 'root', actions: [], allowed: [] } }));
    expect(malformed.can('card.write')).toBe(false);
    expect(malformed.error).toBe(ACCESS_ERROR);
  });

  it('explains a denied direct link and allows one whose action is listed', () => {
    const viewer = permissions(reading({ data: ACCESS_FIXTURES.viewer }));
    expect(accessDecision(viewer, 'drivers.read')).toEqual({
      state: 'denied',
      message: 'This screen needs drivers.read, which your viewer role does not allow.',
    });
    const owner = permissions(reading({ data: ACCESS_FIXTURES.owner }));
    expect(accessDecision(owner, 'media.delete')).toEqual({ state: 'ready', message: null });
  });
});
