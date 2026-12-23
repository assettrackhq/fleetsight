// The library's list and the bytes behind it, with Range so a browser can seek.
// The app serves them rather than the web server because a clip is evidence, not a static asset.

import { DAY_S } from '@routly/contract';
import { type Context, Hono } from 'hono';
import { can } from '../access/rbac.js';
import { limits } from '../config/limits.js';
import type { Media } from '../db/schema.js';
import { lineOf } from '../domain/core/index.js';
import {
  addStoryComment,
  dropMedia,
  findServable,
  heldTotals,
  holdClips,
  indexCsv,
  makeStoryEvent,
  mediaItemOf,
  nameStory,
  releaseClips,
  safe,
  searchMedia,
  storyComments,
  storyIndex,
} from '../domain/media/index.js';
import { mapLimit } from '../infra/mapLimit.js';
import { parseRange } from '../infra/range.js';
import { webStream } from '../infra/webStream.js';
import { contentDisposition, zipFits, zipResponse } from '../infra/zip.js';
import { media as storage } from '../ports/index.js';
import { audited, bodyOf, may, signedIn, type Vars, viewed, withUnits } from './kit.js';
import { readerZone } from './readerZone.js';

export const clips = new Hono<Vars>();

clips.get('/', signedIn, async (c) => c.json(await searchMedia(withUnits(c), await readerZone(c))));

clips.get('/held', signedIn, async (c) => c.json(await heldTotals()));

clips.get('/:id', signedIn, async (c) => {
  const item = await mediaItemOf(c.req.param('id'));
  return item ? c.json(item) : c.json({ error: 'no such file' }, 404);
});

function idsOf(value: unknown): string[] | null {
  if (value === undefined) return [];
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : null;
}

clips.post('/hold', may('media.hold'), async (c) => {
  const me = c.get('user')!;
  const body = await bodyOf<{ ids?: unknown; days?: unknown; reason?: unknown }>(c);
  const ids = idsOf(body.ids);
  if (!ids) return c.json({ error: 'ids must be a list of file ids' }, 400);
  if (body.days !== undefined && typeof body.days !== 'number')
    return c.json({ error: 'days must be a number' }, 400);
  if (body.reason !== undefined && typeof body.reason !== 'string')
    return c.json({ error: 'reason must be text' }, 400);
  const done = await holdClips(
    { ids, days: body.days, reason: body.reason },
    { id: me.id, name: me.name },
  );
  if ('error' in done) return c.json({ error: done.error }, 400);

  await audited(c, 'media.hold', ids.join(','), {
    held: done.held,
    heldUntil: done.heldUntil.toISOString(),
    reason: body.reason,
  });
  return c.json(done);
});

clips.post('/release', may('media.hold'), async (c) => {
  const body = await bodyOf<{ ids?: unknown }>(c);
  const ids = idsOf(body.ids);
  if (!ids) return c.json({ error: 'ids must be a list of file ids' }, 400);
  const done = await releaseClips(ids);
  if ('error' in done) return c.json({ error: done.error }, 400);

  await audited(c, 'media.release', ids.join(','), { released: done.released });
  return c.json(done);
});

/// What a player can be shown inline. Everything else is a download.
const PLAYABLE = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/wav',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

/**
 * The bytes. Exported because a shared link hands the same file to somebody with no account, and
 * Range belongs in one place: a player that cannot seek is a player nobody uses.
 */
export async function sendFile(c: Context, row: Media, download: boolean): Promise<Response> {
  if (!storage().holds(row.storageKey)) return c.json({ error: 'bad storage key' }, 400);
  const size = await storage().size(row.storageKey);
  if (size === null) return c.json({ error: 'file is not on this disk' }, 410);

  /// The browser is asked to show a clip, never to run one: a row whose content type is not a
  /// kind a player understands is handed over as a download, whatever the camera called it.
  const type = row.contentType || 'application/octet-stream';
  const playable = PLAYABLE.has(type.split(';')[0]!.trim().toLowerCase());
  const asFile = download || !playable;
  const range = parseRange(c.req.header('range'), size);
  if (range.kind === 'unsatisfiable')
    return new Response(null, {
      status: 416,
      headers: { 'content-range': `bytes */${size}` },
    });
  const { start, end } = range.kind === 'part' ? range : { start: 0, end: size - 1 };
  const status = range.kind === 'part' ? 206 : 200;

  const disposition = contentDisposition(asFile ? 'attachment' : 'inline', row.fileName);
  // An empty file has no byte to start a read stream at, and HEAD opens no file at all.
  const body =
    c.req.method === 'HEAD' || size === 0
      ? null
      : webStream(storage().open(row.storageKey, { start, end }));
  return new Response(body, {
    status,
    headers: {
      'content-type': type,
      'content-length': String(size === 0 ? 0 : end - start + 1),
      'accept-ranges': 'bytes',
      'cache-control': `private, max-age=${DAY_S}`,
      ...(status === 206 ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
      /// Nothing the file itself says may widen what it is treated as, and nothing served from
      /// here may reach the console's origin: a clip store is not a place to run a page from.
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      ...(disposition ? { 'content-disposition': disposition } : {}),
    },
  });
}

clips.get('/:id/file', signedIn, async (c) => {
  const row = await findServable(c.req.param('id'));
  if (!row) return c.json({ error: 'no such file' }, 404);

  /// Watching is one right and taking a copy away is another, so the query parameter is checked
  /// here too: the console hides the button, which stops nobody who can type a URL.
  const download = c.req.query('download') === '1';
  const me = c.get('user');
  if (download && me && !can(me.role, 'media.download')) {
    return c.json({ error: 'not allowed: media.download' }, 403);
  }
  await viewed(c, download ? 'media.download' : 'media.view', row.id, { kind: row.kind });
  return sendFile(c, row, download);
});

/** Every file of the story still on disk, one zip, with an index of which camera, when and where. */
clips.get('/:id/package', may('media.download'), async (c) => {
  const found = await storyIndex(c.req.param('id'));
  if (!found) return c.json({ error: 'no such file' }, 404);
  /// A row whose file is gone from the disk would end the archive early, after the 200 went out.
  const present: { line: (typeof found.lines)[number]; size: number }[] = [];
  const sizes = await mapLimit(found.lines, limits.media.sizeAtOnce, async (line) =>
    storage().holds(line.storageKey) ? await storage().size(line.storageKey) : null,
  );
  for (const [index, line] of found.lines.entries()) {
    const size = sizes[index] ?? null;
    if (size !== null) present.push({ line, size });
  }
  const lines = present.map((p) => p.line);
  const index = lines.map(({ storageKey: _, ...l }) => l);
  const indexCsvBytes = new TextEncoder().encode(indexCsv(lines));
  const indexJson = new TextEncoder().encode(
    JSON.stringify({ unit: found.unit, files: index }, null, 2),
  );
  const weighed = [
    { name: 'index.csv', size: indexCsvBytes.length },
    { name: 'index.json', size: indexJson.length },
    ...present.map((p) => ({ name: p.line.file, size: p.size })),
  ];
  if (!zipFits(weighed)) {
    return c.json({ error: 'this story is over 4 GB: download its files one by one' }, 413);
  }
  await audited(c, 'media.package', c.req.param('id'), { files: lines.length });
  const name = lines[0]?.file.split('_ch')[0] ?? safe(found.unit);
  return zipResponse(
    [
      { name: 'index.csv', data: indexCsvBytes },
      { name: 'index.json', data: indexJson },
      ...(c.req.method === 'HEAD'
        ? []
        : lines.map((l) => ({
            name: l.file,
            data: storage().open(l.storageKey) as AsyncIterable<Uint8Array>,
          }))),
    ],
    `${name}.zip`,
  );
});

clips.get('/:id/comments', signedIn, async (c) => {
  const comments = await storyComments(c.req.param('id'));
  if (!comments) return c.json({ error: 'no such file' }, 404);
  return c.json({ comments });
});

clips.post('/:id/comments', may('card.write'), async (c) => {
  const me = c.get('user')!;
  const body = await bodyOf<{ body?: string }>(c);
  const text = lineOf(body.body);
  if (!text) return c.json({ error: 'body is required' }, 400);
  const id = c.req.param('id');
  const made = await addStoryComment(id, { id: me.id, name: me.name }, text);
  if (!made) return c.json({ error: 'no such file' }, 404);
  await audited(c, 'card.write', id, { comment: made.id });
  return c.json(made, 201);
});

clips.post('/:id/event', may('video.record'), async (c) => {
  const me = c.get('user');
  const made = await makeStoryEvent(c.req.param('id'), me?.name ?? '');
  if (!made) return c.json({ error: 'no such file' }, 404);
  if (made.made) await audited(c, 'media.event', made.eventId, { from: c.req.param('id') });
  return c.json({ eventId: made.eventId }, made.made ? 201 : 200);
});

clips.patch('/:id', may('card.write'), async (c) => {
  const body = await bodyOf<{ title?: unknown }>(c);
  if (body.title === undefined) return c.json({ error: 'title: a name, or null to clear it' }, 400);
  const done = await nameStory(c.req.param('id'), body.title);
  if (!done) return c.json({ error: 'no such file' }, 404);
  if ('error' in done) return c.json({ error: done.error }, 400);
  await audited(c, 'media.name', c.req.param('id'), { title: done.title });
  return c.json(done);
});

clips.delete('/:id', may('media.delete'), async (c) => {
  const me = c.get('user')!;
  const gone = await dropMedia(c.req.param('id'), { id: me.id, name: me.name });
  if (!gone) return c.json({ error: 'no such file' }, 404);
  await audited(c, 'media.delete', c.req.param('id'), { files: gone.length });
  return c.json({ deleted: gone.length });
});
