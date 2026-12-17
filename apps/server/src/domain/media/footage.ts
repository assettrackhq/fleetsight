// A pull off a camera's card, queued for the gateway: the checks a person's request gets,
// apart from the row it leaves behind and the wire shape the console reads.
import {
  MINUTE_MS,
  PULL_MODES,
  type PullMode,
  type PullStatus,
  QUALITIES,
  type Quality,
} from '@fleetsight/contract';
import { and, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { event, eventComment, sdRequest, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import type { Actor, FootageRequest } from '../core/index.js';
import { CHANNELS_MAX, channelOn, findCamera, isChannelNumber } from '../fleet/index.js';
import { trackBetween } from '../ingest/index.js';
import { openPullFor, pullColumns } from './openPull.js';

/// The card a pull asked from Playback makes: a moment somebody wants the footage of.
export const FOOTAGE_TYPE = 'footage_request';

type Card = { at: Date; note: string };

/// The card part of a request: absent, a moment and a note, or what was wrong with it.
function cardOf(raw: unknown): Card | null | { error: string } {
  if (raw === undefined || raw === null) return null;
  const card = raw as { at?: unknown; note?: unknown };
  const at = asDate(card.at);
  if (!at) return { error: 'a card needs its moment: at' };
  if (card.note !== undefined && typeof card.note !== 'string') return { error: 'a note is text' };
  const note = (card.note ?? '').trim();
  if (note.length > limits.text.note) {
    return { error: `a note of ${limits.text.note} characters at the most` };
  }
  return { at, note };
}

/// Where the unit was at a moment: the fix nearest it within a minute either side.
async function spotAt(vehicleId: string, at: Date) {
  const t = at.getTime();
  const near = (await trackBetween(vehicleId, t - MINUTE_MS, t + MINUTE_MS)) ?? [];
  let best: (typeof near)[number] | undefined;
  for (const p of near)
    if (!best || Math.abs(Date.parse(p.at) - t) < Math.abs(Date.parse(best.at) - t)) best = p;
  return best ?? null;
}

export type { FootageRequest };

export type SdRequestStatus = PullStatus;

export type Pull = {
  id: string;
  vehicleId: string;
  channels: number[];
  from: Date;
  to: Date;
  mode: PullMode;
  quality: Quality;
  status: SdRequestStatus;
  progress: number;
  sizeBytes: number;
  mediaIds: string[];
  error: string | null;
  askedByName: string;
  askedAt: Date;
  attempts: number;
  sentAt: Date | null;
  eventId: string | null;
};

export type SdRequest = {
  id: string;
  vehicleId: string;
  vehicleName: string;
  channels: number[];
  from: string;
  to: string;
  mode: PullMode;
  quality: Quality;
  status: SdRequestStatus;
  progress: number;
  sizeBytes: number;
  mediaIds: string[];
  error: string | null;
  askedBy: string;
  askedAt: string;
  attempts: number;
  /// When the camera stops being given the benefit of the doubt. A pull that shows no deadline is
  /// one nobody has asked the camera for yet, so it has nothing to be late for.
  dueAt: string | null;
  /** When the camera took the order; nothing is heard from it again until the files land. */
  sentAt: string | null;
  /** The card the pull was asked from, if it was. */
  eventId: string | null;
};

export function out(row: Pull, vehicleName: string | null): SdRequest {
  return {
    id: row.id,
    vehicleId: row.vehicleId,
    vehicleName: vehicleName ?? '',
    channels: row.channels,
    from: row.from.toISOString(),
    to: row.to.toISOString(),
    mode: row.mode,
    quality: row.quality,
    status: row.status,
    progress: row.progress,
    sizeBytes: row.sizeBytes,
    mediaIds: row.mediaIds,
    error: row.error,
    askedBy: row.askedByName,
    askedAt: row.askedAt.toISOString(),
    attempts: row.attempts,
    dueAt: dueAt(row),
    sentAt: row.sentAt?.toISOString() ?? null,
    eventId: row.eventId,
  };
}

/// The same deadline dispatch.ts fails a pull on, said out loud: a console that shows only
/// "running" leaves an operator watching a row that will never change. A running pull of either
/// mode gets the short wait there, since the camera has already taken the order.
function dueAt(row: Pull): string | null {
  if (row.status !== 'running' || !row.sentAt) return null;
  const wait = row.to.getTime() - row.from.getTime() + limits.footage.nowDeadline;
  return new Date(row.sentAt.getTime() + wait).toISOString();
}

/// An ISO 8601 time with its zone, `Z` or an offset. `new Date` would read a zone-less time in the
/// host's zone and roll an impossible day into the next month, so neither is accepted.
const ZONED = z.iso.datetime({ offset: true });

export function asDate(raw: unknown): Date | null {
  const read = ZONED.safeParse(raw);
  return read.success ? new Date(read.data) : null;
}

/// A queued pull, the refusal to give the route, or null when the vehicle is not here. `eventId`
/// files the pull on a card that already exists; it is never read from the body, so a caller cannot
/// put footage on a card of its choosing.
export async function requestFootage(
  input: FootageRequest,
  actor: Actor,
  eventId?: string | null,
): Promise<SdRequest | { error: string } | null> {
  if (typeof input.vehicleId !== 'string') return null;
  const found = await findCamera(input.vehicleId);
  if (!found) return null;

  const asked = input.channels;
  if (!Array.isArray(asked) || asked.length === 0 || !asked.every(isChannelNumber)) {
    return { error: `a channel is a number from 1 to ${CHANNELS_MAX}` };
  }
  /// The same channel twice is one channel: a camera told to send one stream twice would send it
  /// twice over a link somebody pays for by the megabyte.
  const channels = [...new Set<number>(asked)].sort((a, b) => a - b);
  if (channels.some((n) => !channelOn(found, n))) return { error: 'that channel is switched off' };

  /// A mode nobody meant is refused rather than quietly turned into `now`: `now` is the expensive
  /// one, and 'whenOnline' is the obvious typo for the free one.
  if (input.mode !== undefined && !PULL_MODES.includes(input.mode as PullMode)) {
    return { error: 'a mode: now or when_online' };
  }

  if (input.quality !== undefined && !QUALITIES.includes(input.quality as Quality)) {
    return { error: 'a quality: sd or hd' };
  }

  const from = asDate(input.from);
  const to = asDate(input.to);
  if (!from || !to || to.getTime() <= from.getTime()) {
    return { error: 'a window: from before to' };
  }
  if (to.getTime() - from.getTime() > limits.footage.longestPull) {
    return { error: `${limits.footage.longestPull / MINUTE_MS} minutes at the most in one pull` };
  }
  const card = cardOf(input.card);
  if (card && 'error' in card) return card;

  const vehicleId = input.vehicleId;
  const mode = input.mode === 'when_online' ? 'when_online' : 'now';
  const quality = input.quality === 'hd' ? 'hd' : 'sd';
  return db.transaction(async () => {
    /// The lock makes two requests for one window take turns, so the second sees the first.
    await db.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`pull:${vehicleId}:${from.getTime()}:${to.getTime()}`}))`,
    );
    const open = await openPullFor(vehicleId, { from, to }, mode, quality, channels);
    if (open) {
      /// A clip is never moved off a card somebody else's pull already put it on.
      if (eventId && !open.eventId) {
        const [adopted] = await db
          .update(sdRequest)
          .set({ eventId })
          .where(and(eq(sdRequest.id, open.id), isNull(sdRequest.eventId)))
          .returning({ eventId: sdRequest.eventId });
        return out({ ...open, eventId: adopted?.eventId ?? open.eventId }, open.vehicleName);
      }
      return out(open, open.vehicleName);
    }

    const cardId =
      eventId ?? (card ? await makeCard(found, vehicleId, card, channels, actor) : null);
    const made = (
      await db
        .insert(sdRequest)
        .values({
          id: newId(),
          vehicleId,
          channels,
          from,
          to,
          mode,
          quality,
          status: 'queued',
          progress: 0,
          sizeBytes: 0,
          mediaIds: [],
          error: null,
          /// The route refuses an anonymous caller before it gets here, so the id is always a
          /// string; the empty fallback only keeps the column's non-null type satisfied.
          askedByName: actor.name,
          askedAt: new Date(),
          eventId: cardId,
        })
        .returning()
    )[0]!;
    return out(made, found.name);
  });
}

/// A card on the board for the moment, with the note as its first comment.
async function makeCard(
  found: { ident: string },
  vehicleId: string,
  card: Card,
  channels: number[],
  actor: Actor,
): Promise<string> {
  const id = newId();
  const spot = await spotAt(vehicleId, card.at);
  await db.insert(event).values({
    id,
    key: `pull:${id}`,
    ident: found.ident,
    vehicleId,
    type: FOOTAGE_TYPE,
    occurredAt: card.at,
    receivedAt: new Date(),
    ingestedAt: new Date(),
    lat: spot?.position.latitude ?? null,
    lon: spot?.position.longitude ?? null,
    speedKmh: spot?.position.speed ?? null,
    channel: channels[0] ?? null,
    source: 'sd',
    detail: { by: actor.name },
  });
  if (card.note)
    await db.insert(eventComment).values({
      id: newId(),
      eventId: id,
      authorId: actor.id ?? '',
      authorName: actor.name,
      body: card.note,
      kind: 'comment',
    });
  return id;
}

async function find(id: string) {
  return (
    await db
      .select({ ...pullColumns, vehicleName: vehicle.name })
      .from(sdRequest)
      .leftJoin(vehicle, eq(vehicle.id, sdRequest.vehicleId))
      .where(eq(sdRequest.id, id))
  )[0];
}

/// A page of pulls, the newest first, as the console lists them; `units` narrows to theirs, and
/// `total` counts every pull that matches.
export async function listPulls(asked: {
  units?: string[];
  offset: number;
  limit: number;
}): Promise<{ rows: SdRequest[]; total: number }> {
  const where = asked.units ? inArray(sdRequest.vehicleId, asked.units) : undefined;
  const rows = await db
    .select({ ...pullColumns, vehicleName: vehicle.name })
    .from(sdRequest)
    .leftJoin(vehicle, eq(vehicle.id, sdRequest.vehicleId))
    .where(where)
    .orderBy(desc(sdRequest.askedAt), desc(sdRequest.id))
    .limit(asked.limit)
    .offset(asked.offset);
  const total = (await db.select({ n: count() }).from(sdRequest).where(where))[0]?.n ?? 0;
  return { rows: rows.map((row) => out(row, row.vehicleName)), total };
}

/// A failed pull put back in the queue, or why it was not.
export async function retryPull(id: string): Promise<SdRequest | 'missing' | 'not_failed'> {
  const requeued = await db
    .update(sdRequest)
    .set({ status: 'queued', attempts: 0, error: null, sentAt: null })
    .where(and(eq(sdRequest.id, id), eq(sdRequest.status, 'failed')))
    .returning({ id: sdRequest.id });

  const after = await find(id);
  if (!after) return 'missing';
  return requeued.length === 0 ? 'not_failed' : out(after, after.vehicleName);
}

/// A pull taken off the queue, unless the camera is sending it right now.
export async function removePull(id: string): Promise<'removed' | 'missing' | 'running'> {
  const gone = await db
    .delete(sdRequest)
    .where(and(eq(sdRequest.id, id), ne(sdRequest.status, 'running')))
    .returning({ id: sdRequest.id });
  if (gone.length > 0) return 'removed';

  const left = (await find(id)) !== undefined;
  return left ? 'running' : 'missing';
}
