// A clip or a story's files handed to somebody with no account: making the link, opening it, and
// what the charts beside it are allowed to carry.
import { randomBytes } from 'node:crypto';
import { and, count, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { hashPassword } from '../../../auth/password.js';
import { limits } from '../../../config/limits.js';
import { DAY_MS } from '../../../config/time.js';
import { columns, db } from '../../../db/client.js';
import { acrossOrgs } from '../../../db/org.js';
import { media, organization, shareLink, vehicle } from '../../../db/schema.js';
import { newId } from '../../../infra/id.js';
import type { Actor, ClipShare } from '../../core/index.js';
import { sensorSeries } from '../../ingest/index.js';
import { storyFiles } from '../stories.js';
import { daysAsked, randomPassword, TOKEN_BYTES, usable } from './common.js';

/// What the route needs to answer with, including the one look at the password anybody gets.
export type SharedClip = {
  id: string;
  mediaId: string;
  token: string;
  password: string;
  expiresAt: Date;
  days: number;
};

/// One link, the refusal to give the route, or null when the clip is not here.
export async function shareClip(
  mediaId: string,
  input: ClipShare,
  actor: Actor,
): Promise<SharedClip | { error: string } | null> {
  const row = (await db.select(columns(media)).from(media).where(eq(media.id, mediaId)))[0];
  if (!row || row.status === 'gone') return null;

  /// A moment to end at, picked on a calendar, wins over a count of days.
  const most = Date.now() + limits.shares.mostDays * DAY_MS;
  const until = input.until === undefined ? null : new Date(String(input.until));
  if (
    until &&
    (Number.isNaN(+until) || +until <= Date.now() || +until > most + limits.shares.clockSlack)
  )
    return { error: `until: a moment from now up to ${limits.shares.mostDays} days ahead` };
  const asked = until ? Math.ceil((+until - Date.now()) / DAY_MS) : await daysAsked(input.days);
  if (typeof asked !== 'number') return asked;

  /// Only files of the same story, still on disk: a link must not reach a file nobody picked.
  const story = (await storyFiles(mediaId)).filter((f) => f.status !== 'gone');
  let ids = [row.id];
  if (input.ids !== undefined) {
    if (!Array.isArray(input.ids) || input.ids.length === 0)
      return { error: 'ids: one or more files of the story' };
    const wanted = [...new Set(input.ids.map(String))];
    if (wanted.some((id) => !story.some((f) => f.id === id)))
      return { error: 'ids: only files of this story that are still on disk' };
    ids = wanted;
  }

  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  /// Shown once, here, and never again: what is stored is a scrypt hash, so nobody with the
  /// database can watch the clip either.
  const password = randomPassword();
  const expiresAt = until ?? new Date(Date.now() + asked * DAY_MS);
  const made = (
    await db
      .insert(shareLink)
      .values({
        id: newId(),
        token,
        mediaId: ids[0] ?? row.id,
        mediaIds: ids.length > 1 ? ids : null,
        withMap: input.map === true,
        withSensors: input.sensors === true,
        passwordHash: await hashPassword(password),
        createdById: actor.id,
        createdByName: actor.name,
        createdAt: new Date(),
        expiresAt,
      })
      .returning(columns(shareLink))
  )[0]!;

  return { id: made.id, mediaId: made.mediaId, token, password, expiresAt, days: asked };
}

export const liveClipLink = async (token: string) =>
  usable(
    (
      await db
        .select({ link: shareLink })
        .from(shareLink)
        .innerJoin(organization, eq(organization.id, shareLink.orgId))
        .where(and(eq(shareLink.token, token), isNull(organization.deletedAt)))
    )[0]?.link,
  );

/** Whose working link a token is; a deleted organization has no public scope to enter. */
export const clipLinkOrg = async (token: string): Promise<string | undefined> =>
  (
    await acrossOrgs(() =>
      db
        .select({ org: shareLink.orgId })
        .from(shareLink)
        .innerJoin(organization, eq(organization.id, shareLink.orgId))
        .where(and(eq(shareLink.token, token), isNull(organization.deletedAt))),
    )
  )[0]?.org;

/** The files a link opens, in the order they were picked. */
export const linkIds = (link: { mediaId: string; mediaIds: string[] | null }) =>
  link.mediaIds?.length ? link.mediaIds : [link.mediaId];

/// The files behind a link, counted as one more open; null when all have gone since it was made.
export async function openClipLink(link: {
  id: string;
  mediaId: string;
  mediaIds: string[] | null;
}) {
  const ids = linkIds(link);
  const rows = (
    await db
      .select({ row: columns(media), vehicleName: vehicle.name })
      .from(media)
      .leftJoin(vehicle, eq(vehicle.id, media.vehicleId))
      .where(inArray(media.id, ids))
  )
    .filter((r) => r.row.status !== 'gone')
    .sort((a, b) => ids.indexOf(a.row.id) - ids.indexOf(b.row.id));
  const found = rows[0];
  if (!found) return null;
  await db
    .update(shareLink)
    .set({ opens: sql`${shareLink.opens} + 1` })
    .where(eq(shareLink.id, link.id));
  return { ...found, rows };
}

/**
 * The track and the charts beside a shared clip: the window its files cover with a little either
 * side, and in it only what the link was made to carry. What a link shares is decided here, so a
 * caller cannot be handed a position the sharer kept back.
 */
export async function sharedSeries(
  link: { withMap: boolean; withSensors: boolean },
  vehicleId: string | null,
  rows: { startedAt: Date; durationMs: number }[],
) {
  if (!vehicleId || !rows.length || (!link.withMap && !link.withSensors)) return null;
  const pad = limits.shares.context;
  const from = Math.min(...rows.map((r) => +r.startedAt)) - pad;
  const to = Math.max(...rows.map((r) => +r.startedAt + r.durationMs)) + pad;
  // A public link may not start an unbounded walk over the unit's history.
  const raw = await sensorSeries(vehicleId, from, to, false, { bounded: true });
  if (!raw) return null;
  // A clip's window is minutes long and cannot reach the limit; if it ever does, a logged 500.
  if ('error' in raw) throw new Error(raw.error);
  return {
    sensors: link.withSensors ? raw.sensors : [],
    points: raw.points.map((p) => ({
      at: p.at,
      position: link.withMap ? p.position : null,
      values: link.withSensors ? p.values : {},
      params: {},
      alarms: [],
    })),
  };
}

/// A page of clip links, newest first, with what a list row names the clip by, and how many there
/// are in all.
export const listClipLinks = async (asked: { offset: number; limit: number }) => ({
  rows: await db
    .select({
      link: shareLink,
      ident: media.ident,
      fileName: media.fileName,
      startedAt: media.startedAt,
      vehicleName: vehicle.name,
    })
    .from(shareLink)
    .leftJoin(media, eq(media.id, shareLink.mediaId))
    .leftJoin(vehicle, eq(vehicle.id, media.vehicleId))
    .orderBy(desc(shareLink.createdAt), desc(shareLink.id))
    .limit(asked.limit)
    .offset(asked.offset),
  total: (await db.select({ n: count() }).from(shareLink))[0]?.n ?? 0,
  active:
    (
      await db
        .select({ n: count() })
        .from(shareLink)
        .where(and(isNull(shareLink.revokedAt), gt(shareLink.expiresAt, new Date())))
    )[0]?.n ?? 0,
});

/// The revoked row, or undefined when there was no such link still standing.
export const revokeClipLink = async (id: string) =>
  (
    await db
      .update(shareLink)
      .set({ revokedAt: new Date() })
      .where(and(eq(shareLink.id, id), isNull(shareLink.revokedAt)))
      .returning(columns(shareLink))
  )[0]!;

/// The file behind a link, or null once it is gone from the install.
export async function clipFile(mediaId: string) {
  const row = (await db.select(columns(media)).from(media).where(eq(media.id, mediaId)))[0];
  return row && row.status !== 'gone' ? row : null;
}
