// Corners of serving and discarding media: names a camera chose, archives that must not end
// early or escape their folder, deletes that meet a disk that refuses, and pulls with no gateway.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const store = mkdtempSync(join(tmpdir(), 'routly-'));
const ports = await import('../ports/index.js');
const { diskMedia } = await import('../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(store) });

const { db } = await import('../db/client.js');
const { audit, event, media, sdRequest, user, vehicle } = await import('../db/schema.js');
const { clips } = await import('./media.js');
const { events } = await import('./events.js');
const { dispatchPulls, incidentFiles } = await import('../domain/media/index.js');
const { zip, entryName, contentDisposition } = await import('../infra/zip.js');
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
await db.insert(user).values(owner);
await db.insert(vehicle).values({ id: 'veh1', ident: 'cam-1', name: 'Van' });

const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', owner);
  await next();
});
app.route('/media', clips);
app.route('/events', events);

const START = new Date('2026-12-03T09:30:00.000Z');
async function clip(id: string, patch: Partial<typeof media.$inferInsert> = {}, body = 'video') {
  writeFileSync(join(store, `${id}.mp4`), body);
  await db.insert(media).values({
    id,
    key: id,
    ident: 'cam-1',
    vehicleId: 'veh1',
    kind: 'clip',
    source: 'sd',
    channel: 1,
    startedAt: START,
    durationMs: 20_000,
    sizeBytes: body.length,
    status: 'ready',
    storageKey: `${id}.mp4`,
    contentType: 'video/mp4',
    fileName: `${id}.mp4`,
    ...patch,
  });
}

const unzip = async (res: Response) => {
  const dir = mkdtempSync(join(tmpdir(), 'zip-'));
  writeFileSync(join(dir, 'p.zip'), Buffer.from(await res.arrayBuffer()));
  execFileSync('unzip', ['-q', 'p.zip', '-d', 'out'], { cwd: dir });
  return join(dir, 'out');
};

it('serves a file whose name is not ASCII or holds a line break instead of failing the response', async () => {
  await clip('ru', { fileName: '\u0432\u0438\u0434\u0435\u043e.mp4' });
  await clip('nl', { fileName: 'a\r\nset-cookie: x=1.mp4' });

  const ru = await app.request('/media/ru/file');
  expect(ru.status).toBe(200);
  const disposition = ru.headers.get('content-disposition')!;
  expect(disposition).toContain('filename="_____.mp4"');
  expect(disposition).toContain("filename*=UTF-8''%D0%B2%D0%B8%D0%B4%D0%B5%D0%BE.mp4");

  const nl = await app.request('/media/nl/file?download=1');
  expect(nl.status).toBe(200);
  expect(nl.headers.get('content-disposition')).not.toMatch(/[\r\n]/);
  expect(nl.headers.get('set-cookie')).toBeNull();
});

it('writes a header value that quotes, percent signs and separators cannot break', () => {
  expect(contentDisposition('inline', 'a"b%c\\d/e.mp4')).toBe(
    `inline; filename="a_b_c_d_e.mp4"; filename*=UTF-8''a%22b%25c_d_e.mp4`,
  );
  expect(contentDisposition('inline', '\n\r')).toBeNull();
  expect(() => contentDisposition('inline', 'a\ud800.mp4')).not.toThrow();
});

it('leaves a clip whose file is gone out of the story package, and refuses one over 4 GB', async () => {
  await clip('p1', { storyKey: 'story' });
  await clip('p2', { storyKey: 'story', channel: 2 });
  await clip('p3', { storyKey: 'story', channel: 3 });
  unlinkSync(join(store, 'p2.mp4'));

  const res = await app.request('/media/p1/package');
  expect(res.status).toBe(200);
  const out = await unzip(res);
  expect(readdirSync(out).filter((f) => f.endsWith('.mp4'))).toHaveLength(2);
  const index = readdirSync(out);
  expect(index).toContain('index.json');

  truncateSync(join(store, 'p3.mp4'), 5 * 1024 ** 3);
  const big = await app.request('/media/p1/package');
  expect(big.status).toBe(413);
});

it('names the files of an incident package by their last path segment, and skips a missing one', async () => {
  await db.insert(event).values({
    id: 'ev1',
    key: 'ev1',
    ident: 'cam-1',
    vehicleId: 'veh1',
    type: 'harsh_brake',
    occurredAt: START,
    receivedAt: START,
  });
  await clip('e1', { eventId: 'ev1', fileName: '../../x.sh' });
  await clip('e2', { eventId: 'ev1', fileName: '..\\..\\x.sh', channel: 2 });
  await clip('e3', { eventId: 'ev1', fileName: '..', channel: 3 });
  await clip('e4', { eventId: 'ev1', fileName: 'gone.mp4', channel: 4 });
  unlinkSync(join(store, 'e4.mp4'));

  const files = await incidentFiles('ev1');
  expect(files.map((f) => f.name)).toEqual(['files/x.sh', 'files/e2-x.sh', 'files/e3']);

  // More clips than one hold may name: every one of them is held all the same.
  const { limits } = await import('../config/limits.js');
  const page = limits.pages.media as { most: number };
  const most = page.most;
  page.most = 2;
  const res = await Promise.resolve(app.request('/events/ev1/package')).finally(() => {
    page.most = most;
  });
  expect(res.status).toBe(200);
  const out = await unzip(res);
  expect(readdirSync(join(out, 'files')).sort()).toEqual(['e2-x.sh', 'e3', 'x.sh']);
  const held = await db.select().from(media).where(eq(media.eventId, 'ev1'));
  expect(held.filter((row) => row.heldUntil === null)).toEqual([]);
});

it('refuses an entry name that climbs out of the archive folder', async () => {
  expect(entryName('files/../../x.sh')).toBe('files/x.sh');
  expect(entryName('/etc/passwd')).toBe('etc/passwd');
  expect(entryName('..')).toBe('file');
  const chunks: Uint8Array[] = [];
  for await (const chunk of zip([{ name: '../../evil', data: new Uint8Array([1]) }]))
    chunks.push(chunk);
  expect(Buffer.concat(chunks).includes(Buffer.from('../'))).toBe(false);
});

it('writes the audit row and leaves the files on disk for the trash', async () => {
  await clip('d1', { storyKey: 'doomed' });
  await clip('d2', { storyKey: 'doomed', channel: 2 });
  const remove = vi.spyOn(ports.media(), 'remove');

  const res = await app.request('/media/d1', { method: 'DELETE' });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ deleted: 2 });
  expect(remove).not.toHaveBeenCalled();
  remove.mockRestore();
  expect(existsSync(join(store, 'd1.mp4'))).toBe(true);
  expect(existsSync(join(store, 'd2.mp4'))).toBe(true);
  const rows = await db.select().from(audit).where(eq(audit.action, 'media.delete'));
  expect(rows).toHaveLength(1);
  expect(await db.select().from(media).where(eq(media.storyKey, 'doomed'))).toHaveLength(0);
});

it('fails a pull when the install has no gateway, instead of leaving it queued', async () => {
  await db.insert(sdRequest).values({
    id: 'orphan',
    vehicleId: 'veh1',
    channels: [1],
    from: START,
    to: new Date(+START + 60_000),
    mediaIds: [],
  });
  const done = await dispatchPulls();
  expect(done.failed).toBe(1);
  const row = (await db.select().from(sdRequest).where(eq(sdRequest.id, 'orphan')))[0];
  expect(row?.status).toBe('failed');
  expect(row?.error).toBe('no gateway is configured on this install');
});
