// The library's page of media and the one row behind a file download.
import { and, count, desc, eq, gt, gte, inArray, isNotNull, lte, ne, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { changed, columns, db } from '../../db/client.js';
import { event, type Media, media, shareLink, vehicle } from '../../db/schema.js';
import { dayOf, daySpan } from '../../reports/day.js';
import { scopeIds, unitsOf } from '../fleet/index.js';
import { installZone } from '../settings/index.js';
import { putInTrash } from '../trash/index.js';
import { storyFiles, storyKey, storyKind, storyStarts } from './stories.js';
import './trash.js';

const KINDS = ['clip', 'photo', 'audio', 'other'] as const;
const SOURCES = ['event', 'live', 'sd'] as const;

export type MediaSearch = Record<string, string | undefined>;

/// The console's window comes from two date inputs, so a bare day names the whole of that day in
/// the install's zone; a full timestamp is taken as the instant it names.
async function bound(raw: string | undefined, end: boolean): Promise<Date | null> {
  if (!raw) return null;
  const day = dayOf(raw);
  if (day) {
    const span = daySpan(day.day, await installZone());
    return new Date(end ? span.end - 1 : span.start);
  }
  const at = new Date(raw);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * What the library may see. `storageKey` and the gateway's own `key` stay here: one is a path on
 * this disk and the other is only ever useful for replaying a batch.
 */
export function shownMedia(row: Media, vehicleName: string | null, shared: boolean) {
  return {
    id: row.id,
    ident: row.ident,
    vehicleId: row.vehicleId,
    vehicleName,
    eventId: row.eventId,
    recordingId: row.recordingId,
    kind: row.kind,
    source: row.source,
    channel: row.channel,
    startedAt: row.startedAt,
    durationMs: row.durationMs,
    sizeBytes: row.sizeBytes,
    status: row.status,
    contentType: row.contentType,
    fileName: row.fileName,
    expiresAt: row.expiresAt,
    heldUntil: row.heldUntil,
    heldReason: row.heldReason,
    heldByName: row.heldByName,
    heldAt: row.heldAt,
    title: row.title,
    shared,
  };
}

/// A live link, not any link: a revoked or expired one must leave the clip looking unshared, or
/// the badge in the library says somebody still has it when nobody does. Counted in the same
/// statement as the row, so a page of clips is still one query.
function liveShares() {
  return sql<number>`(select count(*)::int from ${shareLink}
      where ${shareLink.mediaId} = ${media.id}
        and ${shareLink.revokedAt} is null
        and ${shareLink.expiresAt} > ${new Date()})`;
}

/**
 * An event's files, in the same shape the library answers with, so the console has one description
 * of a clip and neither surface leaks a storage path. The unit's name comes from the card, which
 * has already joined it.
 */
export async function mediaOfEvent(eventId: string, vehicleName: string | null) {
  const shared = liveShares();
  return (
    await db
      .select({ row: columns(media), shared })
      .from(media)
      .where(eq(media.eventId, eventId))
      .orderBy(media.channel, media.startedAt)
  ).map((r) => shownMedia(r.row, vehicleName, Number(r.shared) > 0));
}

/// `of` narrows to the story holding one file; it is an argument of its own so no query string can set it.
export async function searchMedia(input: MediaSearch, of?: string) {
  const unit = input.unit;
  const units = await scopeIds(unitsOf(input.units), unitsOf(input.groups));
  const source = SOURCES.find((one) => one === input.source);
  const kind = KINDS.find((one) => one === input.kind);
  const from = await bound(input.from, false);
  const to = await bound(input.to, true);

  const page = Math.max(1, Math.trunc(Number(input.page)) || 1);
  const asked = Math.trunc(Number(input.pageSize)) || limits.pages.media.size;
  const pageSize = Math.min(limits.pages.media.most, Math.max(1, asked));

  const narrow = [
    unit ? eq(media.vehicleId, unit) : undefined,
    units ? inArray(media.vehicleId, units) : undefined,
    source ? eq(media.source, source) : undefined,
    kind ? eq(media.kind, kind) : undefined,
    from ? gte(media.startedAt, from) : undefined,
    to ? lte(media.startedAt, to) : undefined,
    input.q?.trim() ? sql`${media.title} ilike ${`%${input.q.trim()}%`}` : undefined,
    of
      ? sql`${storyKey('media')} = (select ${storyKey('m3')} from media m3 where m3.id = ${of})`
      : undefined,
    // A story is one item: its first file stands for it and carries every file as parts.
    sql`${media.id} = (select m2.id from media m2 where ${storyKey('m2')} = ${storyKey('media')}
      order by m2.started_at, m2.id limit 1)`,
  ].filter((part) => part !== undefined);
  const where = narrow.length > 0 ? and(...narrow) : undefined;

  const rows = await db
    .select({
      row: media,
      vehicleName: vehicle.name,
      shared: liveShares(),
      key: storyKey('media'),
      storyKind: storyKind('media'),
      eventType: event.type,
    })
    .from(media)
    .leftJoin(vehicle, eq(vehicle.id, media.vehicleId))
    .leftJoin(event, eq(event.id, media.eventId))
    .where(where)
    .orderBy(desc(media.startedAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const total = (await db.select({ n: count() }).from(media).where(where))[0]?.n ?? 0;

  const keys = rows.map((r) => String(r.key));
  const parts = keys.length
    ? await db
        .select({ row: columns(media), key: storyKey('media'), shared: liveShares() })
        .from(media)
        .where(sql`${storyKey('media')} in (${sql.join(keys, sql`, `)})`)
        .orderBy(media.channel, media.startedAt)
    : [];
  const starts = await storyStarts(rows.map((r) => ({ kind: r.storyKind, id: String(r.key) })));
  return {
    media: rows.map((r) => ({
      ...shownMedia(r.row, r.vehicleName, Number(r.shared) > 0),
      story: {
        kind: r.storyKind,
        id: String(r.key),
        ...(starts.get(String(r.key)) ?? { by: null, at: null }),
      },
      eventType: r.eventType ?? null,
      parts: parts
        .filter((p) => String(p.key) === String(r.key))
        .map((p) => shownMedia(p.row, r.vehicleName, Number(p.shared) > 0)),
    })),
    total,
    page,
    pageSize,
  };
}

/** The library item a file belongs to: its story, the way the list shows it. */
export async function mediaItemOf(id: string) {
  return (await searchMedia({ pageSize: '1' }, id)).media[0] ?? null;
}

export interface HoldInput {
  ids: string[];
  days?: number;
  reason?: string;
}

export interface Actor {
  id: string;
  name: string;
}

/**
 * Hold a clip past the install's retention. Retention is the install's policy and a hold is one
 * person's decision about one incident, so the hold wins and says who made it and why.
 */
export async function holdClips(input: HoldInput, actor: Actor) {
  const ids = [...new Set(input.ids ?? [])].filter((id) => typeof id === 'string' && id.length > 0);
  if (ids.length === 0) return { error: 'name at least one clip' } as const;
  if (ids.length > limits.pages.media.most) return { error: 'too many clips at once' } as const;

  const reason = (input.reason ?? '').trim();

  /// A hold with no days asked is one somebody lets go by hand: it lasts as long as a hold may.
  const asked = input.days === undefined ? limits.retention.holdMostDays : Math.trunc(input.days);
  if (!Number.isFinite(asked) || asked < 1 || asked > limits.retention.holdMostDays) {
    return { error: `days must be between 1 and ${limits.retention.holdMostDays}` } as const;
  }

  const now = new Date();
  const heldUntil = new Date(now.getTime() + asked * DAY_MS);
  const rows = await db.select(columns(media)).from(media).where(inArray(media.id, ids));
  if (rows.length === 0) return { error: 'no such clip' } as const;

  /// A file already deleted cannot be held back: holding it would promise bytes that are gone.
  const servable = rows.filter((row) => row.status !== 'gone');
  if (servable.length === 0) return { error: 'those files are already gone' } as const;

  /// Status is asked again here: a sweep deleting one of these meanwhile has it gone by now.
  const held = await db
    .update(media)
    .set({
      heldUntil,
      heldReason: reason ? reason.slice(0, limits.text.reason) : null,
      heldByName: actor.name,
      heldAt: now,
    })
    .where(
      and(
        inArray(
          media.id,
          servable.map((row) => row.id),
        ),
        ne(media.status, 'gone'),
      ),
    )
    .returning({ id: media.id });
  if (held.length === 0) return { error: 'those files are already gone' } as const;

  return { held: held.length, heldUntil, skipped: rows.length - held.length } as const;
}

/** Let a hold go: the clip returns to the install's days, and may be swept on the next pass. */
export async function releaseClips(ids: string[]) {
  const wanted = [...new Set(ids ?? [])].filter((id) => typeof id === 'string' && id.length > 0);
  if (wanted.length === 0) return { error: 'name at least one clip' } as const;

  const released = changed(
    await db
      .update(media)
      .set({ heldUntil: null, heldReason: null, heldByName: null, heldAt: null })
      .where(and(inArray(media.id, wanted), isNotNull(media.heldUntil))),
  );

  return { released } as const;
}

/** What the hold costs the disk: the one number an install needs before the disk is full. */
export async function heldTotals(now = new Date()) {
  const row = (
    await db
      .select({ n: count(), bytes: sql<number>`coalesce(sum(${media.sizeBytes}), 0)::float8` })
      .from(media)
      .where(and(eq(media.status, 'ready'), gt(media.heldUntil, now)))
  )[0];
  return { held: row?.n ?? 0, sizeBytes: Number(row?.bytes ?? 0) };
}

/**
 * Takes an item out of the library: the row and, for a recording, every camera's part with it.
 * The rows go to the trash and their files stay until it drops them; `null` when there is no such
 * item.
 */
export async function dropMedia(
  id: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<Media[] | null> {
  const rows = await storyFiles(id);
  if (rows.length === 0) return null;
  await db.transaction(async () => {
    for (const row of rows) await putInTrash('media', row.id, by);
  });
  return rows;
}

/** Names a story, or clears its name with null or blank; null when there is no such file. */
export async function nameStory(
  id: string,
  title: unknown,
): Promise<{ title: string | null } | { error: string } | null> {
  if (title !== null && typeof title !== 'string')
    return { error: 'title: text, or null to clear it' };
  const files = await storyFiles(id);
  if (files.length === 0) return null;
  const name = title?.trim().slice(0, limits.text.longestName) || null;
  await db
    .update(media)
    .set({ title: name })
    .where(
      inArray(
        media.id,
        files.map((f) => f.id),
      ),
    );
  return { title: name };
}

/** A file that is gone has no bytes to serve, so it is not found. */
export async function findServable(id: string): Promise<Media | undefined> {
  const row = (await db.select(columns(media)).from(media).where(eq(media.id, id)))[0];
  return row && row.status !== 'gone' ? row : undefined;
}
