import { VIEW_KINDS } from '@routly/contract';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { dashboardShare, user } = await import('../db/schema.js');
const { dashboards, sharedScreens } = await import('./dashboards.js');
const { Hono } = await import('hono');
const { eq } = await import('drizzle-orm');

const owner: User = {
  id: 'u1',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
const mate: User = { ...owner, id: 'u2', email: 'm@example.com', name: 'Mate', role: 'operator' };
const viewer: User = { ...owner, id: 'u3', email: 'v@example.com', name: 'Vee', role: 'viewer' };
await db.insert(user).values([owner, mate, viewer]);

function appFor(who: User) {
  const app = new Hono<Vars>();
  app.use('*', (c, next) => {
    c.set('user', who);
    return next();
  });
  app.route('/dashboards', dashboards);
  return app;
}

/// Nobody is signed in on the far end of a link, which is the whole point of it.
const asStranger = (() => {
  const app = new Hono<Vars>();
  app.route('/shared', sharedScreens);
  return app;
})();

const asOwner = appFor(owner);
const asMate = appFor(mate);
const asViewer = appFor(viewer);

const send = (target: ReturnType<typeof appFor>, method: string, path: string, body?: unknown) =>
  target.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const WINDOW = { from: '2026-03-01', to: '2026-03-07' };
const screen = {
  parameters: WINDOW,
  widgets: [
    {
      title: 'Alarms a day',
      layout: { x: 0, y: 0, w: 6, h: 4 },
      query: {
        source: 'events',
        window: WINDOW,
        groupBy: [{ field: 'at', granularity: 'day' }],
        metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
      },
      view: { kind: 'line', field: 'events' },
    },
  ],
};

it('saves a screen, lists it and patches it', async () => {
  const made = await send(asOwner, 'POST', '/dashboards', { name: 'Week', definition: screen });
  expect(made.status).toBe(201);
  const body = (await made.json()) as {
    id: string;
    version: number;
    definition: { cards: { key: string; config: { data: string } }[] };
  };
  expect(body.version).toBe(1);
  expect(body.definition.cards[0]?.key).toMatch(/\S/);
  expect(body.definition.cards[0]?.config.data).toBe('report');

  const listed = (await (await send(asOwner, 'GET', `/dashboards`)).json()) as {
    dashboards: { id: string; version: number }[];
  };
  expect(listed.dashboards.map((one) => one.id)).toContain(body.id);
  expect(listed.dashboards.find((one) => one.id === body.id)?.version).toBe(1);

  const patched = await send(asOwner, 'PATCH', `/dashboards/${body.id}`, {
    name: 'This week',
    version: body.version,
  });
  const patchedBody = (await patched.json()) as { name: string; version: number };
  expect(patchedBody.name).toBe('This week');
  expect(patchedBody.version).toBe(2);

  /// A save naming the version it read over one it no longer is is refused, and changes nothing.
  const stale = await send(asOwner, 'PATCH', `/dashboards/${body.id}`, {
    name: 'Lost',
    version: body.version,
  });
  expect(stale.status).toBe(409);
  expect(
    (await (await send(asOwner, 'GET', `/dashboards/${body.id}`)).json()) as { name: string },
  ).toMatchObject({ name: 'This week' });

  /// Reading the new version and saving again works.
  const retried = await send(asOwner, 'PATCH', `/dashboards/${body.id}`, {
    name: 'Retried',
    version: patchedBody.version,
  });
  expect(retried.status).toBe(200);
  expect((await retried.json()) as { name: string; version: number }).toMatchObject({
    name: 'Retried',
    version: 3,
  });

  /// A strict body: a save without the version is refused before the domain is asked.
  expect(
    (await send(asOwner, 'PATCH', `/dashboards/${body.id}`, { name: 'No version' })).status,
  ).toBe(400);
  expect((await send(asOwner, 'PATCH', '/dashboards/nope', { name: 'x', version: 1 })).status).toBe(
    404,
  );

  expect((await send(asOwner, 'GET', '/dashboards/nope')).status).toBe(404);
  expect((await send(asOwner, 'DELETE', `/dashboards/${body.id}`)).status).toBe(200);
  expect((await send(asOwner, 'GET', `/dashboards/${body.id}`)).status).toBe(404);
});

it('answers the whole screen under the parameters the bar sends', async () => {
  const made = await send(asOwner, 'POST', '/dashboards', { name: 'Run me', definition: screen });
  const { id } = (await made.json()) as { id: string };

  const ran = await send(asOwner, 'POST', `/dashboards/${id}/run`, {});
  expect(ran.status).toBe(200);
  const body = (await ran.json()) as { name: string; widgets: { answer?: { rows: unknown[] } }[] };
  expect(body.name).toBe('Run me');
  /// No events in this database at all, and the widget still answers: an empty screen is an answer.
  expect(body.widgets[0]?.answer?.rows).toEqual([]);

  const nobody = await send(asViewer, 'POST', `/dashboards/${id}/run`, { from: '2026-04-01' });
  expect(nobody.status).toBe(200);
  expect((await send(asOwner, 'POST', '/dashboards/nope/run', {})).status).toBe(404);
});

it('answers a screen that has not been saved yet', async () => {
  const ran = await send(asOwner, 'POST', '/dashboards/run', {
    definition: screen,
    from: '2026-04-01',
    to: '2026-04-07',
  });
  expect(ran.status).toBe(200);
  const body = (await ran.json()) as { widgets: { id: string }[] };
  /// Every widget got an id on the way through, although the draft never named one.
  expect(body.widgets.every((one) => one.id.length > 0)).toBe(true);

  const bad = await send(asOwner, 'POST', '/dashboards/run', {
    definition: {
      widgets: [
        { layout: { x: 0, y: 0, w: 6, h: 2 }, view: { kind: 'table' }, query: { source: 'nope' } },
      ],
    },
  });
  expect(bad.status).toBe(400);
});

it('checks drivers.read on an inline card before running it', async () => {
  const definition = {
    ...screen,
    widgets: [
      {
        ...screen.widgets[0],
        query: { ...screen.widgets[0]?.query, driverIds: ['dashboard-driver'] },
      },
    ],
  };
  const ran = await send(asViewer, 'POST', '/dashboards/run', { definition });
  expect(ran.status).toBe(200);
  expect(await ran.json()).toMatchObject({
    widgets: [{ error: 'Driver selection needs drivers.read.' }],
  });
  expect((await send(asOwner, 'POST', '/dashboards/run', { definition })).status).toBe(200);
});

it('refuses a driver-grouped card even without an explicit selector', async () => {
  const definition = {
    widgets: [
      {
        ...screen.widgets[0],
        query: { ...screen.widgets[0]?.query, groupBy: [{ field: 'driverId' }] },
      },
    ],
  };
  const ran = await send(asViewer, 'POST', '/dashboards/run', { definition });
  expect(ran.status).toBe(200);
  expect(await ran.json()).toMatchObject({
    widgets: [{ error: 'Driver selection needs drivers.read.' }],
  });
  expect((await send(asOwner, 'POST', '/dashboards/run', { definition })).status).toBe(200);
});

it('keeps legacy widget shapes behind the personal-driver gate', async () => {
  const widget = screen.widgets[0]!;
  const mixed = {
    all: [{ field: 'unitId', op: '!=', value: '__none__' }],
    any: [{ field: 'driverName', op: '!=', value: '__none__' }],
  };
  for (const actor of [asViewer, asOwner]) {
    const ran = await send(actor, 'POST', '/dashboards/run', {
      definition: { widgets: [{ ...widget, query: { ...widget.query, filter: [mixed] } }] },
    });
    expect(ran.status).toBe(400);
    expect(await ran.json()).toEqual({
      error: 'widgets[0].query.filter[0]: expected one branch kind',
    });
  }

  const groupedByAlias = {
    widgets: [{ ...widget, query: { ...widget.query, groupBy: ['unit'] } }],
  };
  const owner = await send(asOwner, 'POST', '/dashboards/run', { definition: groupedByAlias });
  expect(owner.status).toBe(200);
  const answer = (await owner.json()) as { widgets: unknown[] };
  expect(answer.widgets[0]).not.toHaveProperty('error');
  const viewer = await send(asViewer, 'POST', '/dashboards/run', { definition: groupedByAlias });
  expect(viewer.status).toBe(200);
  await expect(viewer.json()).resolves.not.toEqual({
    error: 'Driver selection needs drivers.read.',
  });
  for (const alias of ['driver', 'driverGroup']) {
    const definition = {
      widgets: [{ ...widget, query: { ...widget.query, groupBy: [alias] } }],
    };
    const ran = await send(asViewer, 'POST', '/dashboards/run', { definition });
    expect(ran.status).toBe(200);
    expect(await ran.json()).toMatchObject({
      widgets: [{ error: 'Driver selection needs drivers.read.' }],
    });
    expect((await send(asOwner, 'POST', '/dashboards/run', { definition })).status).toBe(200);
  }
});

it('rejects leaf-and-branch widgets, including filtered measures', async () => {
  const widget = screen.widgets[0]!;
  const leaf = { field: 'unitId', op: '=', value: '__none__' };
  const all = [{ field: 'driverId', op: '=', value: 'd1' }];
  const any = [{ field: 'driverName', op: '=', value: 'A driver' }];
  for (const filter of ['filter', 'metrics[0].where'] as const) {
    const metrics = [{ field: 'events', agg: 'sum', as: 'events', where: [{ ...leaf, any }] }];
    const definition = {
      widgets: [
        {
          ...widget,
          query: {
            ...widget.query,
            ...(filter === 'filter' ? { filter: [{ ...leaf, all }] } : { metrics }),
          },
        },
      ],
    };
    for (const actor of [asViewer, asOwner]) {
      const ran = await send(actor, 'POST', '/dashboards/run', { definition });
      expect(ran.status).toBe(400);
      const body = await ran.json();
      expect(body).toMatchObject({ error: expect.stringContaining(filter) });
      expect(body).toMatchObject({
        error: expect.stringContaining('expected a condition or one branch kind'),
      });
    }
  }
  const valid = {
    widgets: [
      { ...widget, query: { ...widget.query, filter: [leaf, { any: [{ all: [leaf] }] }] } },
    ],
  };
  for (const actor of [asViewer, asOwner]) {
    const ran = await send(actor, 'POST', '/dashboards/run', { definition: valid });
    expect(ran.status).toBe(200);
    expect(((await ran.json()) as { widgets: unknown[] }).widgets[0]).not.toHaveProperty('error');
  }
});

it('refuses a widget the compiler cannot answer, and a viewer who tries to save', async () => {
  const bad = await send(asOwner, 'POST', '/dashboards', {
    name: 'Bad',
    definition: { widgets: [{ ...screen.widgets[0], query: { source: 'nope', window: WINDOW } }] },
  });
  expect(bad.status).toBe(400);
  expect((await bad.json()) as unknown).toEqual({
    error:
      'widgets[0].query.source: expected one of trips, events, media, units, health, zoneVisits, stops',
  });

  const wide = await send(asOwner, 'POST', '/dashboards', {
    name: 'Wide',
    definition: {
      widgets: [{ ...screen.widgets[0], layout: { x: 0, y: 0, w: 13, h: 4 } }],
    },
  });
  expect(wide.status).toBe(400);
  expect((await wide.json()) as unknown).toEqual({
    error: 'widgets[0].layout.w: expected a number at most 12',
  });

  const wrongView = await send(asOwner, 'POST', '/dashboards', {
    name: 'Wrong view',
    definition: { widgets: [{ ...screen.widgets[0], view: { kind: 'donut' } }] },
  });
  expect(wrongView.status).toBe(400);
  expect((await wrongView.json()) as unknown).toEqual({
    error: `widgets[0].view.kind: expected one of ${VIEW_KINDS.join(', ')}`,
  });

  const refused = await send(asViewer, 'POST', '/dashboards', { name: 'Mine', definition: screen });
  expect(refused.status).toBe(403);
  expect((await refused.json()) as unknown).toEqual({ error: 'not allowed: report.save' });
  /// A viewer still reads: a dashboard is a question, and running questions is what the role is for.
  expect((await send(asViewer, 'GET', '/dashboards')).status).toBe(200);
});

it('refuses a visibility it does not know instead of sharing the screen with the install', async () => {
  const typo = await send(asOwner, 'POST', '/dashboards', {
    name: 'Draft',
    definition: screen,
    visibility: 'Private',
  });
  expect(typo.status).toBe(400);
  expect((await typo.json()) as unknown).toEqual({ error: 'visibility: install, private' });
});

it('keeps a private screen out of everyone else’s sight', async () => {
  const made = await send(asOwner, 'POST', '/dashboards', {
    name: 'Draft',
    definition: screen,
    visibility: 'private',
  });
  const { id } = (await made.json()) as { id: string };

  const theirs = (await (await send(asMate, 'GET', '/dashboards')).json()) as {
    dashboards: { id: string }[];
  };
  expect(theirs.dashboards.map((one) => one.id)).not.toContain(id);
  for (const method of ['GET', 'PATCH', 'DELETE']) {
    const answer = await send(
      asMate,
      method,
      `/dashboards/${id}`,
      method === 'GET' ? undefined : { name: 'Theirs now', version: 1 },
    );
    expect(answer.status).toBe(404);
  }
  expect((await send(asOwner, 'GET', `/dashboards/${id}`)).status).toBe(200);
});

it('lets only the maker of a screen make it private', async () => {
  const made = await send(asOwner, 'POST', '/dashboards', { name: 'Shared', definition: screen });
  const { id } = (await made.json()) as { id: string };
  const hidden = await send(asMate, 'PATCH', `/dashboards/${id}`, {
    visibility: 'private',
    version: 1,
  });
  expect(hidden.status).toBe(400);
  expect((await send(asOwner, 'GET', `/dashboards/${id}`)).status).toBe(200);
  const own = await send(asOwner, 'PATCH', `/dashboards/${id}`, {
    visibility: 'private',
    version: 1,
  });
  expect(own.status).toBe(200);
});

/// The catalogue is data, so nothing but a run proves it: every widget of every template goes
/// through the compiler and then the database, and a typo in a field name fails here and not on
/// the morning somebody opens the screen.
it('offers a catalogue whose every template answers', async () => {
  const listed = (await (await send(asOwner, 'GET', '/dashboards/templates')).json()) as {
    groups: { key: string }[];
    templates: { id: string; group: string; widgets: number }[];
  };
  expect(listed.groups).toHaveLength(6);
  const groups = new Set(listed.groups.map((one) => one.key));
  expect(listed.templates.length).toBeGreaterThanOrEqual(groups.size);
  for (const one of listed.templates) {
    expect(groups.has(one.group)).toBe(true);
    expect(one.widgets).toBeGreaterThan(0);
  }

  for (const one of listed.templates) {
    const made = await send(asOwner, 'POST', `/dashboards/templates/${one.id}`);
    expect(made.status, one.id).toBe(201);
    const copy = (await made.json()) as {
      id: string;
      definition: { parameters: { from: string; to: string }; cards: { key: string }[] };
    };
    expect(copy.definition.parameters.from <= copy.definition.parameters.to).toBe(true);
    expect(copy.definition.cards).toHaveLength(one.widgets);
    expect(new Set(copy.definition.cards.map((card) => card.key)).size).toBe(one.widgets);

    const ran = (await (await send(asOwner, 'POST', `/dashboards/${copy.id}/run`, {})).json()) as {
      widgets: { title?: string; error?: string }[];
    };
    for (const widget of ran.widgets)
      expect(widget.error, `${one.id}: ${widget.title ?? ''}`).toBeUndefined();
  }
});

it('has no template under a name it does not know, and none for a viewer', async () => {
  expect((await send(asOwner, 'POST', '/dashboards/templates/nope')).status).toBe(404);
  const typo = await send(asOwner, 'POST', '/dashboards/templates/driving-week', {
    visibility: 'Private',
  });
  expect(typo.status).toBe(400);
  const refused = await send(asViewer, 'POST', '/dashboards/templates/driving-week');
  expect(refused.status).toBe(403);
  expect((await send(asViewer, 'GET', '/dashboards/templates')).status).toBe(200);
});

type Made = { id: string; token: string; password: string; mode: string; url: string };

const open = (token: string, password: unknown, peer = '') =>
  asStranger.request(
    `/shared/${token}/open`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    },
    { incoming: { socket: { remoteAddress: peer } } },
  );

it('hands out a live link and a snapshot, and only the live one moves', async () => {
  const saved = (await (
    await send(asOwner, 'POST', '/dashboards', { name: 'Shared week', definition: screen })
  ).json()) as { id: string; version: number };

  const frozen = (await (
    await send(asOwner, 'POST', `/dashboards/${saved.id}/share`, { mode: 'snapshot', days: 3 })
  ).json()) as Made;
  const living = (await (
    await send(asOwner, 'POST', `/dashboards/${saved.id}/share`, {})
  ).json()) as Made;
  expect(frozen.mode).toBe('snapshot');
  expect(living.mode).toBe('live');
  expect(frozen.url).toContain(`/shared/${frozen.token}`);
  expect(frozen.token).not.toBe(living.token);

  /// A wrong password is the same answer as an empty one, and neither says whether the token exists.
  expect((await open(frozen.token, 'guess')).status).toBe(401);
  expect((await open(frozen.token, '')).status).toBe(401);

  const read = await open(frozen.token, frozen.password);
  expect(read.status).toBe(200);
  const answer = (await read.json()) as {
    name: string;
    mode: string;
    takenAt: string | null;
    widgets: { error?: string }[];
  };
  expect(answer.takenAt).toMatch(/\d/);
  expect(answer.widgets).toHaveLength(1);
  expect(answer.widgets[0]?.error).toBeUndefined();

  /// Rename the screen: the snapshot keeps the name it was shared under, the live link follows.
  await send(asOwner, 'PATCH', `/dashboards/${saved.id}`, {
    name: 'Renamed since',
    version: saved.version,
  });
  expect(
    ((await (await open(frozen.token, frozen.password)).json()) as { name: string }).name,
  ).toBe('Shared week');
  expect(
    ((await (await open(living.token, living.password)).json()) as { name: string }).name,
  ).toBe('Renamed since');

  const listed = (await (await send(asOwner, 'GET', '/dashboards/shares')).json()) as {
    links: { id: string; opens: number; mode: string }[];
  };
  const mine = listed.links.find((one) => one.id === frozen.id);
  expect(mine?.opens).toBe(2);
  expect(listed.links.map((one) => one.mode).sort()).toEqual(['live', 'snapshot']);

  /// Stored before answers named their sources, a snapshot opens with nobody credited.
  const [kept] = await db.select().from(dashboardShare).where(eq(dashboardShare.id, frozen.id));
  const older = JSON.parse(
    JSON.stringify(kept!.taken, (key, value) => (key === 'credits' ? undefined : value)),
  );
  expect(JSON.stringify(older)).not.toBe(JSON.stringify(kept!.taken));
  await db.update(dashboardShare).set({ taken: older }).where(eq(dashboardShare.id, frozen.id));
  const reopened = await open(frozen.token, frozen.password);
  expect(reopened.status).toBe(200);
  expect(await reopened.json()).toMatchObject({ widgets: [{ answer: { credits: [] } }] });
  const paged = (await (
    await send(asOwner, 'GET', '/dashboards/shares?pageSize=1&page=2')
  ).json()) as {
    links: { id: string }[];
    total: number;
  };
  expect(paged.total).toBe(listed.links.length);
  expect(paged.links.map((one) => one.id)).toEqual([listed.links[1]?.id]);
});

it('refuses a link to a screen that is not yours, and a revoked one looks like no link at all', async () => {
  const saved = (await (
    await send(asOwner, 'POST', '/dashboards', { name: 'To revoke', definition: screen })
  ).json()) as { id: string };
  const made = (await (
    await send(asOwner, 'POST', `/dashboards/${saved.id}/share`, {})
  ).json()) as Made;
  expect((await open(made.token, made.password)).status).toBe(200);

  expect((await send(asOwner, 'DELETE', `/dashboards/shares/${made.id}`)).status).toBe(200);
  expect((await open(made.token, made.password)).status).toBe(404);
  /// Revoking twice is not an error anybody can act on, but it is not a second success either.
  expect((await send(asOwner, 'DELETE', `/dashboards/shares/${made.id}`)).status).toBe(404);
  expect((await open('nosuchtoken', 'x')).status).toBe(404);

  /// A viewer may not share, and a screen somebody else is keeping private is not there to share.
  expect((await send(asViewer, 'POST', `/dashboards/${saved.id}/share`, {})).status).toBe(403);
  const hidden = (await (
    await send(asMate, 'POST', '/dashboards', {
      name: 'Mine alone',
      definition: screen,
      visibility: 'private',
    })
  ).json()) as { id: string };
  expect((await send(asOwner, 'POST', `/dashboards/${hidden.id}/share`, {})).status).toBe(404);
  expect((await send(asOwner, 'POST', `/dashboards/${saved.id}/share`, { days: 999 })).status).toBe(
    400,
  );
});

it('turns a password guesser away after a few misses, right password included, and stops writing refusals', async () => {
  const { limits } = await import('../config/limits.js');
  const { audit } = await import('../db/schema.js');
  const saved = (await (
    await send(asOwner, 'POST', '/dashboards', { name: 'Guessed at', definition: screen })
  ).json()) as { id: string };
  const made = (await (
    await send(asOwner, 'POST', `/dashboards/${saved.id}/share`, {})
  ).json()) as Made;

  for (let i = 0; i < limits.access.attempts; i++) {
    expect((await open(made.token, `guess-${i}`, '192.0.2.1')).status).toBe(401);
  }
  const held = await open(made.token, made.password, '192.0.2.1');
  expect(held.status).toBe(429);
  expect(Number(held.headers.get('retry-after'))).toBeGreaterThan(0);
  for (let i = 0; i < 5; i++) await open(made.token, `more-${i}`, '192.0.2.1');

  /// The count is the guesser's, not the link's: anybody else holding the URL still gets in.
  expect((await open(made.token, made.password, '192.0.2.77')).status).toBe(200);

  const refusals = (await db.select().from(audit)).filter(
    (row) => row.action === 'dashboard.refused' && row.target === saved.id,
  );
  expect(refusals).toHaveLength(limits.access.attempts);
});
