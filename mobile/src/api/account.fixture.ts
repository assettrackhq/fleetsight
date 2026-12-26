// The signed-in person and the account writes the fixture mode answers outside the hosted
// navigation journal. These are exact contract responses, never a stand-in permission table.
import { type FixtureWrite, wrote } from './fixtures';
import type { Me } from './schema';

export const PERSON: Me = {
  id: 'fixture-user',
  email: 'evidence@fixture.invalid',
  name: 'Evidence Reader',
  firstName: 'Evidence',
  lastName: 'Reader',
  role: 'viewer',
  twoFactor: false,
  appearance: null,
  measurement: { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' },
  notifying: null,
  readerTimezone: 'UTC',
  organizationTimezone: null,
  timezone: null,
  limits: {
    shareDefaultDays: 7,
    shareMostDays: 90,
    pullLongestMinutes: 120,
    recordingLongestMinutes: 60,
    cardWatchMinutes: 60,
    liveTilesMost: 1,
    unitSpanDays: 31,
    mediaPageMost: 100,
    mailsLinks: false,
  },
};

// Writes the hosted navigation flow does not perform, so they answer in fixture mode without
// joining its expected request journal.
export const screenWrites: readonly FixtureWrite[] = [
  wrote({
    method: 'put',
    path: '/v1/auth/profile',
    status: 200,
    answer: { ...PERSON, firstName: 'Evidence', lastName: 'Reader' },
  }),
  wrote({
    method: 'put',
    path: '/v1/auth/measurement',
    status: 200,
    answer: { ok: true },
  }),
  wrote({
    method: 'put',
    path: '/v1/auth/appearance',
    status: 200,
    answer: { ok: true },
  }),
  wrote({
    method: 'post',
    path: '/v1/auth/email',
    status: 503,
    answer: { error: 'this install sends no mail: it has to be set up first' },
  }),
  wrote({
    method: 'post',
    path: '/v1/auth/email/confirm',
    status: 200,
    answer: { ok: true },
  }),
];
