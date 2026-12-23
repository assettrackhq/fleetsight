import type { CardStatus, Comment } from '@/api';
import { comments, events, me, media, units, users } from '../fixtures';
import { hotspotsOf } from '../hotspots';
import { matchEvents, page } from '../query';
import type { Body } from './index.js';
import { eventContext } from './trips.js';

export function handleEvents(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  _seg: string[],
): unknown {
  if (root === 'events') {
    if (one === 'hotspots') return hotspotsOf(matchEvents(query));
    if (one === 'counts') {
      const rows = matchEvents(query);
      const by = (s: CardStatus) => rows.filter((e) => e.event.reviewStatus === s).length;
      return {
        new: by('new'),
        in_review: by('in_review'),
        action_needed: by('action_needed'),
        done: by('done'),
        mine: rows.filter((e) => e.event.assigneeId === me.id).length,
      };
    }
    if (one && two === 'review') {
      const row = events.find((e) => e.event.id === one);
      if (!row) return {};
      const note = (kind: Comment['kind'], text: string) =>
        comments.push({
          id: `c${comments.length + 1}`,
          eventId: one,
          authorId: me.id,
          authorName: me.name,
          kind,
          body: text,
          at: new Date().toISOString(),
        });
      if (body.status !== undefined) {
        row.event.reviewStatus = body.status as CardStatus;
        row.event.reviewAt = new Date().toISOString();
        note('status', String(body.status));
      }
      if (body.assigneeId !== undefined) {
        row.event.assigneeId = (body.assigneeId as string | null) ?? null;
        note('assignee', users.find((u) => u.id === body.assigneeId)?.name ?? '');
      }
      if (body.outcome !== undefined) {
        row.event.outcome = String(body.outcome) || null;
        note('outcome', String(body.outcome));
      }
      return row;
    }
    if (one && two === 'comments') {
      const made: Comment = {
        id: `c${comments.length + 1}`,
        eventId: one,
        authorId: me.id,
        authorName: me.name,
        kind: 'comment',
        body: String(body.body ?? ''),
        at: new Date().toISOString(),
      };
      comments.push(made);
      return made;
    }
    if (one && method === 'PATCH') {
      const row = events.find((e) => e.event.id === one);
      if (row) Object.assign(row.event, body);
      return row?.event ?? {};
    }
    if (one) {
      const row = events.find((e) => e.event.id === one);
      if (!row) return undefined;
      return {
        ...row,
        // A clip starts ten seconds before its event, as the camera's pre-roll does.
        media: media
          .filter((m) => m.eventId === row.event.id || m.id === row.clipId)
          .map((m) =>
            m.kind === 'clip'
              ? {
                  ...m,
                  startedAt: new Date(Date.parse(row.event.occurredAt) - 10_000).toISOString(),
                }
              : m,
          ),
        thread: comments.filter((c) => c.eventId === row.event.id),
        ...eventContext(
          units.find((u) => u.id === row.event.vehicleId),
          row,
        ),
      };
    }
    return page(matchEvents(query), query, 'events');
  }

  return undefined;
}
