// Pins what a shared link may and may not do: no password no clip, a revoked or expired
// link looks like no link at all, and the library's own list never leaks a path on this disk.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const store = mkdtempSync(join(tmpdir(), 'routly-'));
const ports = await import('../ports/index.js');
const { diskMedia } = await import('../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(store) });

const { db } = await import('../db/client.js');
const { audit, media, setting, shareLink, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { clips } = await import('./media.js');
const { shares, sharePublic } = await import('./shares.js');
const { Hono } = await import('hono');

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
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
const viewer: User = {
  ...owner,
  id: 'u2',
  email: 'viewer@example.com',
  name: 'Viewer',
  role: 'viewer',
};

function consoleFor(who: User) {
  const app = new Hono<Vars>();
  app.use('*', async (c, next) => {
    c.set('user', who);
    await next();
  });
  app.route('/media', shares);
  app.route('/media', clips);
  return app;
}

const asOwner = consoleFor(owner);
const asViewer = consoleFor(viewer);

/// No middleware at all: the recipient of a link has no session, and a test that gives them one
/// would prove nothing about the page they actually see.
const stranger = new Hono<Vars>();
stranger.route('/share', sharePublic);

const BYTES = 'clip-bytes-on-disk';
const START = Date.UTC(2026, 10, 2, 9, 30, 0);

async function addClip(id: string, patch: Partial<typeof media.$inferInsert> = {}) {
  writeFileSync(join(store, `${id}.mp4`), BYTES);
  await db.insert(media).values({
    id,
    key: id,
    ident: 'cam-1',
    vehicleId: 'veh-1',
    kind: 'clip',
    source: 'event',
    channel: 1,
    startedAt: new Date(START),
    durationMs: 12_000,
    sizeBytes: BYTES.length,
    status: 'ready',
    storageKey: `${id}.mp4`,
    contentType: 'video/mp4',
    fileName: `${id}.mp4`,
    // Intake stamps the story on the row, so a fixture that writes one stands in for it.
    storyKey: patch.recordingId ?? patch.eventId ?? id,
    ...patch,
  });
}

type Made = { id: string; token: string; password: string; url: string; expiresAt: string };

async function share(id: string, days = 7): Promise<Made> {
  const res = await asOwner.request(`/media/${id}/share`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ days }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as Made;
}

async function open(token: string, password: unknown, peer = ''): Promise<Response> {
  return await stranger.request(
    `/share/${token}/open`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(password === undefined ? {} : { password }),
    },
    { incoming: { socket: { remoteAddress: peer } } },
  );
}

await db.insert(vehicle).values({ id: 'veh-1', ident: 'cam-1', name: 'Van 4' });

it('shows the clip to somebody who types the password, and serves its bytes with no account', async () => {
  await addClip('m-good');
  const made = await share('m-good');
  expect(made.url.endsWith(`/share/${made.token}`)).toBe(true);

  const res = await open(made.token, made.password);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { media: { vehicleName: string }; fileUrl: string };
  expect(body.media.vehicleName).toBe('Van 4');
  expect(body.fileUrl.startsWith(`/v1/share/${made.token}/file?k=`)).toBe(true);

  const file = await stranger.request(body.fileUrl.replace('/v1', ''));
  expect(file.status).toBe(200);
  expect(await file.text()).toBe(BYTES);
});

it('serves nothing without a password, with the wrong one, or without a watch grant', async () => {
  await addClip('m-locked');
  const made = await share('m-locked');

  const empty = await open(made.token, '');
  expect(empty.status).toBe(401);
  const missing = await open(made.token, undefined);
  expect(missing.status).toBe(401);
  const wrong = await open(made.token, 'not-it');
  expect(wrong.status).toBe(401);
  expect(await wrong.json()).toEqual({ error: 'wrong password' });

  /// The bytes are the thing being protected, so the grant is checked on the file route too and
  /// not only on the page that asks for the password.
  const bare = await stranger.request(`/share/${made.token}/file`);
  expect(bare.status).toBe(404);
  const forged = await stranger.request(`/share/${made.token}/file?k=${Date.now() + 60_000}.nope`);
  expect(forged.status).toBe(404);
});

it('answers 404 for a revoked link and for one that has run out', async () => {
  await addClip('m-revoked');
  const made = await share('m-revoked');
  const open1 = await open(made.token, made.password);
  const { fileUrl } = (await open1.json()) as { fileUrl: string };

  const killed = await asOwner.request(`/media/shares/${made.id}`, { method: 'DELETE' });
  expect(killed.status).toBe(200);
  expect(await killed.json()).toEqual({ ok: true });

  expect((await open(made.token, made.password)).status).toBe(404);
  /// A grant handed out before the link was pulled must stop working at once: whoever revoked it
  /// was told revoking takes effect even with the page open.
  expect((await stranger.request(fileUrl.replace('/v1', ''))).status).toBe(404);
  expect((await asOwner.request(`/media/shares/${made.id}`, { method: 'DELETE' })).status).toBe(
    404,
  );

  await addClip('m-expired');
  await db.insert(shareLink).values({
    id: 'link-expired',
    token: 'expired-token',
    mediaId: 'm-expired',
    passwordHash: await hashPassword('right'),
    createdByName: 'Owner',
    expiresAt: new Date(Date.now() - 1000),
  });
  expect((await open('expired-token', 'right')).status).toBe(404);
  expect((await open('never-existed', 'right')).status).toBe(404);
});

it('counts the opens and lists the link with who gave it out', async () => {
  await addClip('m-counted');
  const made = await share('m-counted', 3);
  await open(made.token, made.password);
  await open(made.token, made.password);

  const res = await asOwner.request('/media/shares');
  const { links } = (await res.json()) as {
    links: { id: string; mediaName: string; createdBy: string; opens: number; revokedAt: null }[];
  };
  const mine = links.find((link) => link.id === made.id);
  expect(mine?.opens).toBe(2);
  expect(mine?.createdBy).toBe('Owner');
  expect(mine?.mediaName).toContain('Van 4');
  expect(mine?.revokedAt).toBeNull();

  /// Every link stays reachable a page at a time, newest first, with the count of all of them.
  type Page = {
    links: { id: string }[];
    total: number;
    page: number;
    pageSize: number;
    active: number;
  };
  const pageOf = async (n: number) =>
    (await (await asOwner.request(`/media/shares?pageSize=1&page=${n}`)).json()) as Page;
  const one = await pageOf(1);
  expect(one.links.map((link) => link.id)).toEqual([made.id]);
  expect([one.page, one.pageSize, one.total]).toEqual([1, 1, links.length]);
  expect((await pageOf(links.length + 1)).links).toEqual([]);
  /// The active count spans every page, not the one row this page holds.
  expect(one.active).toBeGreaterThan(one.links.length - 1);
  expect(one.active).toBe((await pageOf(2)).active);
});

it('marks a clip shared in the library, and unshared again once the link is pulled', async () => {
  await addClip('m-badge');
  const listed = async () => {
    const res = await asOwner.request('/media?unit=veh-1&pageSize=100');
    const body = (await res.json()) as { media: { id: string; shared: boolean }[] };
    return body.media.find((row) => row.id === 'm-badge');
  };

  expect((await listed())?.shared).toBe(false);
  const made = await share('m-badge');
  expect((await listed())?.shared).toBe(true);
  await asOwner.request(`/media/shares/${made.id}`, { method: 'DELETE' });
  expect((await listed())?.shared).toBe(false);
});

it('pages the library, counts the total and never sends a path on this disk', async () => {
  for (let i = 0; i < 5; i += 1) {
    await addClip(`m-page-${i}`, { startedAt: new Date(START + i * 60_000) });
  }

  const res = await asOwner.request('/media?page=2&pageSize=2');
  const body = (await res.json()) as {
    media: Record<string, unknown>[];
    total: number;
    page: number;
    pageSize: number;
  };
  expect(body.page).toBe(2);
  expect(body.pageSize).toBe(2);
  expect(body.media).toHaveLength(2);
  expect(body.total).toBeGreaterThanOrEqual(5);
  expect(body.media[0]).not.toHaveProperty('storageKey');
  expect(body.media[0]).not.toHaveProperty('key');
  expect(Object.keys(body.media[0] ?? {})).toContain('shared');
});

it('filters by unit, source, kind and a window given as two days', async () => {
  await addClip('m-sd', {
    source: 'sd',
    kind: 'photo',
    startedAt: new Date(Date.UTC(2026, 10, 5, 12, 0, 0)),
  });
  await addClip('m-other-unit', { vehicleId: null, ident: 'cam-9' });

  const only = async (query: string) => {
    const res = await asOwner.request(`/media?${query}&pageSize=100`);
    const body = (await res.json()) as { media: { id: string }[] };
    return body.media.map((row) => row.id);
  };

  expect(await only('source=sd')).toEqual(['m-sd']);
  expect(await only('kind=photo')).toEqual(['m-sd']);
  expect(await only('unit=veh-1')).not.toContain('m-other-unit');
  /// A day, not an instant: a clip at noon on the 5th must come back for from=to=2026-11-05.
  expect(await only('from=2026-11-05&to=2026-11-05')).toEqual(['m-sd']);
  expect(await only('from=2026-11-06&to=2026-11-06')).toEqual([]);
});

it('will not let a viewer give out a link', async () => {
  await addClip('m-viewer');
  const res = await asViewer.request(`/media/m-viewer/share`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ days: 7 }),
  });
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error: 'not allowed: media.share' });

  const list = await asViewer.request('/media/shares');
  expect(list.status).toBe(403);
});

it('keeps a row for the share, the open and the refusal', async () => {
  await addClip('m-audited');
  const made = await share('m-audited');
  await open(made.token, 'wrong');
  await open(made.token, made.password);

  const rows = await db.select().from(audit);
  const forThis = rows.filter((row) => row.target === 'm-audited');
  const actions = forThis.map((row) => row.action);
  expect(actions).toContain('media.share');
  expect(actions).toContain('share.refused');
  expect(actions).toContain('share.open');

  const made_by = forThis.find((row) => row.action === 'media.share');
  expect(made_by?.actorName).toBe('Owner');
  /// Nobody is signed in on a shared page, and that is the row most worth having.
  const opened = forThis.find((row) => row.action === 'share.open');
  expect(opened?.actorId).toBeNull();
  /// A token in the log is a password on a screen somebody is allowed to read.
  expect(JSON.stringify(forThis)).not.toContain(made.token);
});

it('refuses a days window nobody should get', async () => {
  await addClip('m-days');
  for (const days of [0, 31, 'soon']) {
    const res = await asOwner.request('/media/m-days/share', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ days }),
    });
    expect(res.status).toBe(400);
  }
});

it('lets the install shorten every link, and stop a role sharing at all', async () => {
  const policy = async (value: unknown) =>
    await db
      .insert(setting)
      .values({ key: 'sharing', value, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: [setting.orgId, setting.key],
        set: { value, updatedAt: new Date() },
      });
  const share = (id: string, body: unknown = {}) =>
    asOwner.request(`/media/${id}/share`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  /// No `days` asked for means the owner's default, so shortening it in Settings shortens what the
  /// console and the tools both hand out.
  await policy({ defaultExpiryDays: 2, whoMayShare: ['owner', 'operator'] });
  await addClip('m-policy');
  const made = await share('m-policy');
  expect(made.status).toBe(201);
  const { expiresAt } = (await made.json()) as { expiresAt: string };
  const days = Math.round((new Date(expiresAt).getTime() - Date.now()) / 86_400_000);
  expect(days).toBe(2);

  /// And an owner may take sharing away from everybody, themselves included: `rbac` still allows
  /// the action, which is why the setting is asked separately and answers 403 rather than 400.
  await policy({ defaultExpiryDays: 2, whoMayShare: [] });
  await addClip('m-off');
  const off = await share('m-off', { days: 3 });
  expect(off.status).toBe(403);
  expect(await off.json()).toEqual({ error: 'this install does not let an owner share a clip' });
});

it('lets an owner delete an item from the library, and refuses a viewer', async () => {
  await addClip('m-drop');

  expect((await asViewer.request('/media/m-drop', { method: 'DELETE' })).status).toBe(403);

  const res = await asOwner.request('/media/m-drop', { method: 'DELETE' });
  expect(res.status).toBe(200);
  expect((await db.select().from(media)).some((row) => row.id === 'm-drop')).toBe(false);
  expect((await asOwner.request('/media/m-drop/file')).status).toBe(404);
  expect((await db.select().from(audit)).some((row) => row.action === 'media.delete')).toBe(true);
  expect((await asOwner.request('/media/m-drop', { method: 'DELETE' })).status).toBe(404);
});

it('shares the picked cameras of a story with the map and the sensors, and nothing else', async () => {
  const { recording, telemetry } = await import('../db/schema.js');
  await db.delete(setting);
  await db
    .insert(recording)
    .values({ id: 'rec-s', vehicleId: 'veh-1', ident: 'cam-1', startedAt: new Date(START) });
  await addClip('s-road', { recordingId: 'rec-s', channel: 1 });
  await addClip('s-cabin', { recordingId: 'rec-s', channel: 2 });
  await addClip('s-third', { recordingId: 'rec-s', channel: 3 });
  await addClip('elsewhere');
  await db
    .insert(telemetry)
    .values({ ident: 'cam-1', at: new Date(START + 2_000), lat: 57.7, lon: 11.9, valid: true });

  const ask = (body: unknown) =>
    asOwner.request('/media/s-road/share', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  expect((await ask({ ids: ['s-road', 'elsewhere'] })).status).toBe(400);

  const res = await ask({ ids: ['s-road', 's-cabin'], map: true, sensors: false });
  expect(res.status).toBe(201);
  const made = (await res.json()) as Made;

  const opened = (await (await open(made.token, made.password)).json()) as {
    files: { media: { id: string }; fileUrl: string }[];
    map: boolean;
    sensors: boolean;
    series: {
      sensors: unknown[];
      points: { position: { latitude: number }; values: object }[];
    } | null;
  };
  expect(opened.files.map((f) => f.media.id)).toEqual(['s-road', 's-cabin']);
  expect(opened).toMatchObject({ map: true, sensors: false });
  expect(opened.series?.sensors).toEqual([]);
  expect(opened.series?.points[0]).toMatchObject({ position: { latitude: 57.7 }, values: {} });

  const cabin = opened.files[1]?.fileUrl ?? '';
  expect((await stranger.request(cabin.replace('/v1', ''))).status).toBe(200);
  const third = cabin.replace('id=s-cabin', 'id=s-third').replace('/v1', '');
  expect((await stranger.request(third)).status).toBe(404);
});

it('ends a link at the moment picked on a calendar, within the longest a link may last', async () => {
  await db.delete(setting);
  await addClip('m-until');
  const ask = (body: unknown) =>
    asOwner.request('/media/m-until/share', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const until = new Date(Date.now() + 3 * 86_400_000 + 3_600_000).toISOString();
  const made = await ask({ until });
  expect(made.status).toBe(201);
  expect(((await made.json()) as Made).expiresAt).toBe(until);
  expect((await ask({ until: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);
  expect((await ask({ until: new Date(Date.now() + 400 * 86_400_000).toISOString() })).status).toBe(
    400,
  );
});

it('names a story for everyone, finds it by that name, and clears it', async () => {
  await addClip('m-name');
  const name = (who: typeof asOwner, title: unknown) =>
    who.request('/media/m-name', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title }),
    });
  expect((await name(asViewer, 'Mine')).status).toBe(403);
  expect((await name(asOwner, 7)).status).toBe(400);
  const done = await name(asOwner, '  Night delivery check  ');
  expect(await done.json()).toEqual({ title: 'Night delivery check' });
  const found = (await (await asOwner.request('/media?q=delivery')).json()) as {
    media: { id: string; title: string | null }[];
  };
  expect(found.media.map((m) => [m.id, m.title])).toEqual([['m-name', 'Night delivery check']]);
  expect(await (await name(asOwner, '')).json()).toEqual({ title: null });
  expect((await name(asOwner, 'x')).status).toBe(200);
  expect(
    (await asOwner.request('/media/nope', { method: 'PATCH', body: '{"title":"a"}' })).status,
  ).toBe(404);
  /// A body without a title is a mistake, not a request to clear the name.
  expect((await asOwner.request('/media/m-name', { method: 'PATCH', body: '{}' })).status).toBe(
    400,
  );
  const kept = (await (await asOwner.request('/media?q=x')).json()) as {
    media: { id: string; title: string | null }[];
  };
  expect(kept.media.find((m) => m.id === 'm-name')?.title).toBe('x');
});

it('turns a password guesser away after a few misses, right password included, and stops writing refusals', async () => {
  const { limits } = await import('../config/limits.js');
  await addClip('m-guessed');
  const made = await share('m-guessed');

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
    (row) => row.action === 'share.refused' && row.target === 'm-guessed',
  );
  expect(refusals).toHaveLength(limits.access.attempts);
});
