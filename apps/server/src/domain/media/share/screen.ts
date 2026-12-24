// A dashboard handed out as a link: live, or the answer as it stood when somebody shared it.
import { randomBytes } from 'node:crypto';
import { and, count, desc, eq, getTableColumns, gt, isNull, ne, or, sql } from 'drizzle-orm';
import { hashPassword } from '../../../auth/password.js';
import { DAY_MS } from '../../../config/time.js';
import { columns, db } from '../../../db/client.js';
import { acrossOrgs } from '../../../db/org.js';
import { dashboard, dashboardShare, organization } from '../../../db/schema.js';
import { newId } from '../../../infra/id.js';
import type { Actor } from '../../core/index.js';
import { getDashboard, type Parameters, runLinkedDashboard } from '../../dashboards/index.js';
import { daysAsked, randomPassword, TOKEN_BYTES, usable } from './common.js';

/// Live, or the answer as it stood. A figure somebody signed off has to still read the same next
/// month, and a screen somebody watches has to move: neither can be the only thing a link does.
export const MODES = ['live', 'snapshot'] as const;
export type Mode = (typeof MODES)[number];

export type SharedScreen = {
  id: string;
  dashboardId: string;
  name: string;
  token: string;
  password: string;
  mode: Mode;
  expiresAt: Date;
  days: number;
};

/** One link to a screen, the refusal to give the route, or null when the screen is not here. */
export async function shareScreen(
  dashboardId: string,
  input: { days?: unknown; mode?: unknown } & Parameters,
  actor: Actor,
): Promise<SharedScreen | { error: string } | null> {
  const screen = await getDashboard(dashboardId);
  if (!screen) return null;

  const asked = await daysAsked(input.days);
  if (typeof asked !== 'number') return asked;
  const mode: Mode = input.mode === 'snapshot' ? 'snapshot' : 'live';

  /// The window the link was made over, kept whole: a live open asks what was shared, and not
  /// whatever the screen's own bar has been dragged to since.
  const over: Parameters = {};
  if (input.from) over.from = input.from;
  if (input.to) over.to = input.to;
  if (input.unitIds?.length) over.unitIds = input.unitIds;
  if (input.groupIds?.length) over.groupIds = input.groupIds;

  let taken: { at: number; widgets: unknown[] } | null = null;
  if (mode === 'snapshot') {
    /// Taken here and not on the first open: a snapshot of a question that does not compile is a
    /// link that fails in somebody else's hands, and this is the last moment anybody is watching.
    const ran = await runLinkedDashboard(dashboardId, over);
    if ('error' in ran) return { error: ran.error };
    taken = { at: Date.now(), widgets: ran.widgets };
  }

  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  const password = randomPassword();
  const expiresAt = new Date(Date.now() + asked * DAY_MS);
  const made = (
    await db
      .insert(dashboardShare)
      .values({
        id: newId(),
        token,
        dashboardId,
        passwordHash: await hashPassword(password),
        mode,
        taken,
        over,
        name: screen.name,
        createdById: actor.id,
        createdByName: actor.name,
        createdAt: new Date(),
        expiresAt,
      })
      .returning(columns(dashboardShare))
  )[0]!;

  return {
    id: made.id,
    dashboardId,
    name: screen.name,
    token,
    password,
    mode,
    expiresAt,
    days: asked,
  };
}

/// A snapshot kept from before answers named their sources holds only the fleet's own data.
const credited = (widgets: unknown[]): unknown[] =>
  (widgets as { answer?: object }[]).map((one) =>
    one.answer ? { ...one, answer: { credits: [], ...one.answer } } : one,
  );

export async function liveScreenLink(token: string) {
  const [row] = await db
    .select({ link: dashboardShare })
    .from(dashboardShare)
    .innerJoin(organization, eq(organization.id, dashboardShare.orgId))
    .where(and(eq(dashboardShare.token, token), isNull(organization.deletedAt)));
  const taken = row?.link?.taken && {
    ...row.link.taken,
    widgets: credited(row.link.taken.widgets),
  };
  return usable(row?.link && { ...row.link, taken: taken ?? null });
}

/** Whose working link a token is; both live screens and snapshots close with the organization. */
export const screenLinkOrg = async (token: string): Promise<string | undefined> =>
  (
    await acrossOrgs(() =>
      db
        .select({ org: dashboardShare.orgId })
        .from(dashboardShare)
        .innerJoin(organization, eq(organization.id, dashboardShare.orgId))
        .where(and(eq(dashboardShare.token, token), isNull(organization.deletedAt))),
    )
  )[0]?.org;

export async function countScreenOpen(linkId: string): Promise<void> {
  await db
    .update(dashboardShare)
    .set({ opens: sql`${dashboardShare.opens} + 1` })
    .where(eq(dashboardShare.id, linkId));
}

/**
 * A page of the links this person may know about, newest first, and how many there are. A link to somebody's private screen carries
 * that screen's name and its token, so the visibility rule is asked here and not after the limit:
 * a page filtered once it is cut would hide links the viewer is entitled to see. A link whose
 * screen has since been removed has no visibility left to guard, so it stays.
 */
export async function listScreenLinks(
  viewer: string | null,
  asked: { offset: number; limit: number },
) {
  const where = or(
    isNull(dashboard.id),
    ne(dashboard.visibility, 'private'),
    viewer === null ? undefined : eq(dashboard.createdBy, viewer),
  );
  const rows = await db
    .select(getTableColumns(dashboardShare))
    .from(dashboardShare)
    .leftJoin(dashboard, eq(dashboard.id, dashboardShare.dashboardId))
    .where(where)
    .orderBy(desc(dashboardShare.createdAt), desc(dashboardShare.id))
    .limit(asked.limit)
    .offset(asked.offset);
  const total = (
    await db
      .select({ n: count() })
      .from(dashboardShare)
      .leftJoin(dashboard, eq(dashboard.id, dashboardShare.dashboardId))
      .where(where)
  )[0]?.n;
  const active = (
    await db
      .select({ n: count() })
      .from(dashboardShare)
      .leftJoin(dashboard, eq(dashboard.id, dashboardShare.dashboardId))
      .where(and(where, isNull(dashboardShare.revokedAt), gt(dashboardShare.expiresAt, new Date())))
  )[0]?.n;
  return { rows, total: total ?? 0, active: active ?? 0 };
}

/** The link as it stands, so a caller can ask who may touch it before it touches it. */
export const screenLink = async (id: string) =>
  (
    await db.select(columns(dashboardShare)).from(dashboardShare).where(eq(dashboardShare.id, id))
  )[0];

export const revokeScreenLink = async (id: string) =>
  (
    await db
      .update(dashboardShare)
      .set({ revokedAt: new Date() })
      .where(and(eq(dashboardShare.id, id), isNull(dashboardShare.revokedAt)))
      .returning(columns(dashboardShare))
  )[0]!;
