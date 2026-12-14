// A clip handed to somebody with no account, over HTTP: making, listing and pulling links, and
// the far end where a password opens one.
import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { withOrg } from '../db/org.js';
import type { ClipShare } from '../domain/core/index.js';
import {
  clipFile,
  clipLinkOrg,
  granted,
  linkIds,
  listClipLinks,
  liveClipLink,
  openClipLink,
  passwordFits,
  revokeClipLink,
  shareClip,
  sharedSeries,
  shareRefusal,
  shownMedia,
  watchGrant,
} from '../domain/media/index.js';
import { callerIp, writeAudit } from '../infra/audit.js';
import { audited, bodyOf, may, pageOf, passwordAtLink, type Vars } from './kit.js';
import { sendFile } from './media.js';

export const shares = new Hono<Vars>();

shares.post('/:id/share', may('media.share'), async (c) => {
  const me = c.get('user');
  const actor = { id: me?.id ?? null, name: me?.name ?? '' };
  /// Two questions, in this order: may this role ever share (`rbac`, already asked by `may`), and
  /// has this install turned it off since. The second is a setting, so it is asked here and not
  /// baked into the role table.
  const refused = me && (await shareRefusal(me.role, 'clip'));
  if (refused) return c.json({ error: refused }, 403);
  const body = await bodyOf<ClipShare>(c);
  const made = await shareClip(c.req.param('id'), body, actor);
  if (!made) return c.json({ error: 'no such file' }, 404);
  if ('error' in made) return c.json({ error: made.error }, 400);

  /// The link's id, not its token: the audit log is read on a screen, and a token on that screen
  /// is a password nobody meant to hand out.
  await audited(c, 'media.share', made.mediaId, { linkId: made.id, days: made.days });

  return c.json(
    {
      id: made.id,
      token: made.token,
      password: made.password,
      url: `${new URL(c.req.url).origin}/share/${made.token}`,
      expiresAt: made.expiresAt,
    },
    201,
  );
});

shares.get('/shares', may('media.share'), async (c) => {
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const asked = { offset: (page - 1) * pageSize, limit: pageSize };
  const { rows, total, active } = await listClipLinks(asked);

  return c.json({
    total,
    active,
    page,
    pageSize,
    links: rows.map((r) => ({
      id: r.link.id,
      token: r.link.token,
      mediaId: r.link.mediaId,
      mediaIds: linkIds(r.link),
      mediaName: `${r.vehicleName ?? r.ident ?? 'a clip'} · ${r.fileName || (r.startedAt?.toISOString() ?? '')}`,
      createdBy: r.link.createdByName || 'somebody since removed',
      createdAt: r.link.createdAt,
      expiresAt: r.link.expiresAt,
      revokedAt: r.link.revokedAt,
      opens: r.link.opens,
    })),
  });
});

shares.delete('/shares/:id', may('media.share'), async (c) => {
  const row = await revokeClipLink(c.req.param('id'));
  if (!row) return c.json({ error: 'no such link' }, 404);

  await audited(c, 'media.share.revoke', row.mediaId, { linkId: row.id, opens: row.opens });
  return c.json({ ok: true });
});

/** The far end of a link: no session, no role, and the password is the whole of the authorisation. */
export const sharePublic = new Hono<Vars>();

/// Nobody is signed in at this end: the request runs for the organisation that made the link.
sharePublic.use('/:token/*', async (c, next) => {
  const org = await clipLinkOrg(c.req.param('token'));
  await (org ? withOrg(org, next) : next());
});

sharePublic.post('/:token/open', async (c) => {
  const token = c.req.param('token');
  const link = await liveClipLink(token);
  if (!link) return c.json({ error: 'no such link' }, 404);

  const body = await bodyOf<{ password?: unknown }>(c);
  const admitted = await passwordAtLink(
    c,
    link.id,
    () => passwordFits(link, body.password),
    () =>
      writeAudit({
        action: 'share.refused',
        target: link.mediaId,
        detail: { linkId: link.id },
        ip: callerIp(c),
      }),
  );
  if (admitted !== true) return admitted;

  const found = await openClipLink(link);
  if (!found) return c.json({ error: 'the clip is gone' }, 410);
  await writeAudit({
    action: 'share.open',
    target: link.mediaId,
    detail: { linkId: link.id, opens: link.opens + 1 },
    ip: callerIp(c),
  });

  const k = await watchGrant(token, link.expiresAt);
  const files = found.rows.map((f) => ({
    media: shownMedia(f.row, f.vehicleName, true),
    fileUrl: `/v1/share/${token}/file?k=${k}&id=${f.row.id}`,
  }));
  const series = await sharedSeries(
    link,
    found.row.vehicleId,
    found.rows.map((f) => f.row),
  );

  return c.json({
    media: files[0]?.media,
    fileUrl: files[0]?.fileUrl,
    files,
    map: link.withMap,
    sensors: link.withSensors,
    series,
    expiresAt: link.expiresAt,
  });
});

sharePublic.get('/:token/file', async (c) => {
  const token = c.req.param('token');
  const link = await liveClipLink(token);
  if (!link || !(await granted(token, c.req.query('k'))))
    return c.json({ error: 'no such link' }, 404);

  const asked = c.req.query('id') ?? link.mediaId;
  if (!linkIds(link).includes(asked)) return c.json({ error: 'no such link' }, 404);
  const row = await clipFile(asked);
  if (!row) return c.json({ error: 'the clip is gone' }, 410);
  return sendFile(c, row, false);
});
