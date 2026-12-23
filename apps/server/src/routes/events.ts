// The board's events: a filtered page of cards, the column counts, one card with its
// thread, and the two writes a person makes on a card — a review patch and a comment.

import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { CARD_STATUS, eventReview, lineOf } from '../domain/core/index.js';
import {
  addComment,
  commentsOf,
  eventCounts,
  eventDetail,
  eventExists,
  hotspots,
  reviewEvent,
  searchEvents,
} from '../domain/events/index.js';
import { holdClips, incidentFiles, incidentPackage } from '../domain/media/index.js';
import { zipFits, zipResponse } from '../infra/zip.js';
import { media as storage } from '../ports/index.js';
import { audited, bodyOf, may, signedIn, type Vars, viewed, withUnits } from './kit.js';
import { readerZone } from './readerZone.js';

export const events = new Hono<Vars>();

events.get('/', signedIn, async (c) =>
  c.json(await searchEvents(withUnits(c), await readerZone(c))),
);

events.get('/hotspots', signedIn, async (c) =>
  c.json(await hotspots(c.req.query(), await readerZone(c))),
);

events.get('/counts', signedIn, async (c) => {
  const me = c.get('user')!;
  const query = withUnits(c);
  return c.json(await eventCounts((key) => query[key], me.id, await readerZone(c)));
});

/**
 * One incident as one zip: report.json (the card, its clips with hashes, the track either side,
 * the thread and the handling trail, with a digest over the lot) and the files themselves. Assembling it holds the clips, because a
 * package handed out and then swept away by retention is worse than none.
 */
events.get('/:id/package', may('media.download'), async (c) => {
  const me = c.get('user')!;
  const id = c.req.param('id');
  if (c.req.method === 'HEAD') {
    if (!(await eventExists(id))) return c.json({ error: 'no such event' }, 404);
    return zipResponse([], `incident-${id}.zip`);
  }
  const made = await incidentPackage(id, { id: me.id, name: me.name });
  if (!made) return c.json({ error: 'no such event' }, 404);

  const ids = made.manifest.files.filter((f) => f.status !== 'gone').map((f) => f.id);
  // One download for the whole incident: the report with its hashes and thread, and every file
  // the event still has, so nothing has to be fetched one by one.
  const found = await incidentFiles(id);
  const report = new TextEncoder().encode(JSON.stringify(made, null, 2));
  if (!zipFits([{ name: 'report.json', size: report.length }, ...found])) {
    return c.json({ error: 'this incident is over 4 GB: download its files one by one' }, 413);
  }
  /// holdClips takes a page of ids at a time and refuses a longer list outright, so an incident
  /// with more clips than that is held page by page rather than not at all.
  for (let at = 0; at < ids.length; at += limits.pages.media.most) {
    const page = ids.slice(at, at + limits.pages.media.most);
    await holdClips({ ids: page, reason: `incident package ${id}` }, { id: me.id, name: me.name });
  }
  await audited(c, 'media.package', id, { digest: made.digest, files: ids.length });
  return zipResponse(
    [
      { name: 'report.json', data: report },
      ...found.map((f) => ({
        name: f.name,
        data: storage().open(f.key) as AsyncIterable<Uint8Array>,
      })),
    ],
    `incident-${id}.zip`,
  );
});

events.get('/:id', signedIn, async (c) => {
  const detail = await eventDetail(c.req.param('id'));
  if (!detail) return c.json({ error: 'no such event' }, 404);
  await viewed(c, 'card.open', c.req.param('id'));
  return c.json(detail);
});

events.get('/:id/comments', signedIn, async (c) => {
  const comments = await commentsOf(c.req.param('id'));
  if (!comments) return c.json({ error: 'no such event' }, 404);
  return c.json({ comments });
});

events.post('/:id/review', may('card.write'), async (c) => {
  /// `null`, `[]` and `3` are valid JSON, so a body that parsed is not yet an object with fields to
  /// read. One that is not an object carries no status, and saying the status is wrong would send
  /// the caller after the one thing it did not get wrong: it is handed on as the empty patch it is.
  const body: unknown = await c.req.json().catch(() => ({}));
  const parsed = eventReview.safeParse(
    typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {},
  );
  if (!parsed.success) {
    return c.json({ error: `status must be one of ${CARD_STATUS.join(', ')}` }, 400);
  }
  const me = c.get('user');
  const result = await reviewEvent(c.req.param('id'), parsed.data, {
    id: me?.id ?? null,
    name: me?.name ?? '',
  });
  if (!result) return c.json({ error: 'no such event' }, 404);
  if ('error' in result) return c.json({ error: result.error }, 400);
  await audited(c, 'card.write', c.req.param('id'), { status: result.event.reviewStatus });
  return c.json(result);
});

events.post('/:id/comments', may('card.write'), async (c) => {
  const me = c.get('user')!;
  const body = await bodyOf<{ body?: string }>(c);
  const text = lineOf(body.body);
  if (!text) return c.json({ error: 'body is required' }, 400);

  const id = c.req.param('id');
  const made = await addComment(id, { id: me.id, name: me.name }, text);
  if (!made) return c.json({ error: 'no such event' }, 404);
  await audited(c, 'card.write', id, { comment: made.id });
  return c.json(made, 201);
});
