/** Exact typed reads. An unlisted screen fails until it has an explicit fixture answer. */
import { PASSWORD_MINIMUM } from '@/invitation/join';
import { LIMITS } from '../config/limits';
import { accessFixture } from './access.fixtures';
import { PERSON, screenWrites } from './account.fixture';
import {
  type FixtureRead,
  type FixtureRequest,
  type FixtureResponse,
  type FixtureWrite,
  fixtureTransport,
  read,
  requestPath,
  wrote,
} from './fixtures';
import type { Answer, Params, Query, Readable, Units, Zone, ZoneVisits } from './schema';
import { UNIT_GROUPS, VISITS, ZONE_GROUPS, ZONES } from './zone.fixture';

export { screenWrites } from './account.fixture';

const NOW = Date.parse('2026-12-25T06:00:00.000Z');
const COOKIE = 'fs_session=fixture-session; Path=/; HttpOnly; Secure; SameSite=Lax';

export { FIXTURE_ORIGIN, requestPath } from './fixtures';

// Synthetic invitation material is compared in memory and never included in the evidence journal.
export const INVITATION_FIXTURE = {
  token: 'fixture-secret-invitation-token',
  password: 'fixture-secret-password',
} as const;

const EVENTS = { events: [], total: 0, page: 1, pageSize: LIMITS.pageSize };
export function fixtureUnit(index: number): Units['vehicles'][number] {
  const when = new Date(NOW).toISOString();
  return {
    id: `fixture-${index}`,
    ident: `fixture-${index}`,
    name: `Evidence vehicle ${index}`,
    plate: `CI-${index}`,
    vin: `FIXTURE${index}`,
    model: 'Evidence van',
    icon: 'van',
    color: 'blue',
    position: {
      latitude: 36.7 + index / 100,
      longitude: -4.5,
      speed: 0,
      direction: 0,
      satellites: 12,
    },
    odometerKm: 1234,
    acc: false,
    lastSeenAt: when,
    connected: true,
    lastActiveAt: when,
    protocol: 'jt808',
    expectedProtocol: 'jt808',
    cameraChannels: 4,
    cameraSd: 'unknown',
    cameraObstructed: false,
    cameraLostChannels: [],
    cameraLastClipAt: null,
    cameraHealthAt: when,
    cameraSdSince: null,
    cameraObstructedSince: null,
    cameraLostSince: {},
    channels: [],
    createdAt: new Date(NOW - 86_400_000).toISOString(),
    status: 'idle',
    stateMs: 60_000,
    address: null,
    distanceTodayKm: 0,
    engineHours: 2,
    dataMonthBytes: 1024,
    dataTotalBytes: 2048,
    openEvents: 0,
    fix: true,
    cameraHealth: { status: 'working', reasons: [] },
    zones: [],
    trip: {
      settings: {
        detection: 'speed',
        movingKmh: 5,
        stillSeconds: 60,
        minMovingSeconds: 60,
        shortestSeconds: 300,
        leastKm: 0.1,
        idleShortestSeconds: 300,
        gapMinutes: 30,
      },
      own: [],
      ignitionSensor: false,
    },
  };
}

/** Both the runtime and the contract test enumerate this list, rather than hand-copying it. */
// Generic inference narrows each answer and its query names to that generated path's operation.
function listed<P extends Readable>(fixture: {
  path: P;
  query?: readonly (readonly [keyof Query<P, 'get'> & string, string])[];
  answer: Answer<P, 'get'>;
}): FixtureRead {
  return fixture;
}

function bound<P extends Readable>(fixture: {
  path: P;
  params: Params<P, 'get'>;
  query?: readonly (readonly [keyof Query<P, 'get'> & string, string])[];
  answer: Answer<P, 'get'>;
}): FixtureRead {
  // The typed template stays in `path` so contract narrowing finds the route row; the request
  // path is filled from `params`, which is what the transport and evidence journal record.
  return {
    path: fixture.path,
    params: fixture.params as Readonly<Record<string, string>>,
    query: fixture.query,
    answer: fixture.answer,
  };
}

// Only writes the hosted navigation flow itself performs belong in its expected journal: the
// wrong password, the reset letter ask with no mail, and its used reset link.
export const navigationWrites: readonly FixtureWrite[] = [
  wrote({
    method: 'post',
    path: '/v1/auth/password',
    status: 401,
    answer: { error: 'wrong password' },
  }),
  wrote({
    method: 'post',
    path: '/v1/auth/forgot',
    status: 503,
    answer: { error: 'this install sends no mail — ask an owner to set a new password' },
  }),
  wrote({
    method: 'post',
    path: '/v1/auth/reset',
    status: 400,
    answer: { error: 'this link has been used already, or never existed' },
  }),
];

export const navigationReads: readonly FixtureRead[] = [
  listed({ path: '/v1/auth/me', answer: PERSON }),
  // The Account screen carries Account security, whose passkey list loads on mount.
  listed({ path: '/v1/auth/passkeys', answer: { passkeys: [] } }),
  // Fleet reads its controls from the server; this is the viewer's ALLOW answer for PERSON.
  listed({
    path: '/v1/users/allowed',
    answer: accessFixture(PERSON.role, ['video.watch', 'report.run', 'alerts.read']),
  }),
  listed({ path: '/v1/vehicles', answer: <Units>{ vehicles: [1, 2, 3].map(fixtureUnit) } }),
  // The Fleet root draws the zone layer, so this list is part of the hosted navigation flow.
  listed({ path: '/v1/zones', answer: { zones: ZONES } }),
  listed({
    path: '/v1/events/counts',
    answer: { new: 0, in_review: 0, action_needed: 0, done: 0, mine: 0 },
  }),
  listed({
    path: '/v1/events',
    query: [
      ['review', 'new'],
      ['page', '1'],
      ['pageSize', String(LIMITS.pageSize)],
    ],
    answer: EVENTS,
  }),
  listed({
    path: '/v1/events',
    query: [
      ['review', 'new'],
      ['page', '1'],
      ['pageSize', '1'],
    ],
    answer: { ...EVENTS, pageSize: 1 },
  }),
  listed({
    path: '/v1/media',
    query: [
      ['page', '1'],
      ['pageSize', String(LIMITS.pageSize)],
    ],
    answer: { media: [], total: 0, page: 1, pageSize: LIMITS.pageSize },
  }),
];

// Screen-only reads: the hosted navigation flow never opens More -> Zones or a zone detail, so
// these stay out of `navigationReads` and its expected request journal. They are still served in
// the named fixture mode so the zone screens have exact answers in tests and manual runs.
export const screenReads: readonly FixtureRead[] = [
  bound({ path: '/v1/zones/{id}', params: { id: 'fixture-yard' }, answer: ZONES[0] as Zone }),
  bound({ path: '/v1/zones/{id}', params: { id: 'fixture-road' }, answer: ZONES[1] as Zone }),
  bound({ path: '/v1/zones/{id}', params: { id: 'fixture-port' }, answer: ZONES[2] as Zone }),
  listed({ path: '/v1/unit-groups', answer: { groups: UNIT_GROUPS } }),
  listed({ path: '/v1/zone-groups', answer: { groups: ZONE_GROUPS } }),
  bound({
    path: '/v1/zones/{id}/visits',
    params: { id: 'fixture-yard' },
    query: [
      ['page', '1'],
      ['pageSize', String(LIMITS.pageSize)],
    ],
    answer: <ZoneVisits>{
      visits: VISITS,
      total: VISITS.length,
      page: 1,
      pageSize: LIMITS.pageSize,
    },
  }),
  bound({
    path: '/v1/zones/{id}/visits',
    params: { id: 'fixture-road' },
    query: [
      ['page', '1'],
      ['pageSize', String(LIMITS.pageSize)],
    ],
    answer: <ZoneVisits>{ visits: [], total: 0, page: 1, pageSize: LIMITS.pageSize },
  }),
  bound({
    path: '/v1/zones/{id}/visits',
    params: { id: 'fixture-port' },
    query: [
      ['page', '1'],
      ['pageSize', String(LIMITS.pageSize)],
    ],
    answer: <ZoneVisits>{ visits: [], total: 0, page: 1, pageSize: LIMITS.pageSize },
  }),
];

const allReads: readonly FixtureRead[] = [...navigationReads, ...screenReads];
const allWrites: readonly FixtureWrite[] = [...navigationWrites, ...screenWrites];

export const createFixtureTransport = (report?: (request: FixtureRequest) => void) => {
  return fixtureTransport(
    (url, init): FixtureResponse | null => {
      const method = init?.method?.toUpperCase() ?? 'GET';
      if (method === 'POST' && url.pathname === '/v1/users/join') {
        const cookie = init?.headers ? new Headers(init?.headers).get('Cookie') : null;
        try {
          const value: unknown = JSON.parse(String(init?.body));
          if (
            !cookie &&
            typeof value === 'object' &&
            value !== null &&
            'token' in value &&
            value.token === INVITATION_FIXTURE.token &&
            'name' in value &&
            typeof value.name === 'string' &&
            value.name.trim() &&
            'password' in value &&
            typeof value.password === 'string' &&
            value.password.length >= PASSWORD_MINIMUM
          ) {
            return { status: 201, answer: { ok: true } };
          }
        } catch {
          /* Malformed invitation JSON gets the same refusal as an invalid token. */
        }
        return { status: 400, answer: { error: 'This invitation no longer works.' } };
      }
      if (method === 'POST' && url.pathname === '/v1/auth/sign-out') {
        return { status: 200, answer: { ok: true } };
      }
      if (method === 'POST' && url.pathname === '/v1/auth/sign-in') {
        try {
          const value: unknown = JSON.parse(String(init?.body));
          if (
            typeof value === 'object' &&
            value !== null &&
            'email' in value &&
            value.email === PERSON.email &&
            'password' in value &&
            value.password === 'fixture-password'
          ) {
            return { status: 200, answer: PERSON, headers: { 'Set-Cookie': COOKIE } };
          }
        } catch {
          /* Invalid form JSON has the ordinary sign-in refusal. */
        }
        return { status: 401, answer: { error: 'Could not sign in with those details.' } };
      }
      if (method !== 'GET') {
        const write = allWrites.find(
          (item) => item.method === method && item.path === url.pathname,
        );
        if (!write) return null; // Shared transport refuses unsupported writes.
        if (url.searchParams.size > 0) {
          return {
            status: 400,
            answer: { error: 'This exact fixture query is not listed for evidence.' },
          };
        }
        return { status: write.status, answer: write.answer };
      }
      if (
        allReads.some((fixture) => requestPath(fixture) === url.pathname) &&
        !allReads.some((fixture) => read(url, fixture))
      ) {
        return {
          status: 400,
          answer: { error: 'This exact fixture query is not listed for evidence.' },
        };
      }
      for (const fixture of allReads) {
        if (fixture.path === '/v1/auth/me' && read(url, fixture)) {
          const cookie = init?.headers ? new Headers(init.headers).get('Cookie') : null;
          // The process has no session flag after a native restart; SecureStore supplies this
          // fixture's persisted cookie, just as it would for an ordinary install's session.
          return cookie === 'fs_session=fixture-session'
            ? { status: 200, answer: PERSON }
            : { status: 401, answer: { error: 'Not signed in' } };
        }
        const found = read(url, fixture);
        if (found) return found;
      }
      return null; // The shared transport answers a visible 503, never a fabricated empty screen.
    },
    report,
    allWrites,
  );
};

// Only the named development installer reaches this shared in-memory instance.
export const transport = createFixtureTransport();
