import { PLAIN_BRAND } from '@routly/contract';
import { DEFAULT_LETTERS } from '@routly/contract/plain';
import type { DeletedUnitView, Settings, UnitView, UnitViewsIn } from '@/api';
import { ahead, back, DAY, TYPES } from '../fixtures';
import type { Body } from './index.js';

export let settings: Settings = {
  installName: 'Demo fleet · Miami',
  fleetName: 'Demo fleet',
  timezone: 'America/New_York',
  timezoneSet: true,
  retentionDays: 30,
  camera: {
    host: 'fleet.example.com',
    jt808: 7611,
    teltonika: 5027,
    n9m: 8810,
    attachments: 7612,
    video: 1078,
    ftp: 21,
    ftpPassive: '30000-30100',
  },
  mail: { configured: false, from: '', link: '' },
  sharing: { defaultExpiryDays: 7, whoMayShare: ['owner', 'operator'] },
  letters: DEFAULT_LETTERS,
  unitsLocked: false,
  unitsLeft: 0,
  eventTypes: [...TYPES],
};

const demo = (id: string, name: string, shownOn?: UnitView['shownOn']): UnitView => ({
  id,
  version: 1,
  name,
  cards: [],
  ...(shownOn ? { shownOn } : {}),
});

let unitViews: UnitView[] = [
  demo('fleet-overview', 'Fleet overview'),
  demo('miami-depot', 'Miami depot', { groupId: 'g1' }),
  demo('van-3', 'Van 3 daily', { unitId: 'v1' }),
];
let deletedViews: DeletedUnitView[] = [
  {
    ...demo('old-depot', 'Old depot', { groupId: 'g1' }),
    deletedAt: back(2 * DAY),
    purgeAfter: ahead(28 * DAY),
  },
];

export const refusal = (error: string, status: number) =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const sameContent = (a: UnitView, b: UnitView) =>
  a.name === b.name &&
  JSON.stringify(a.shownOn ?? null) === JSON.stringify(b.shownOn ?? null) &&
  JSON.stringify(a.cards) === JSON.stringify(b.cards);

/** One save, merged by view id as the server merges it: the demo refuses a stale change the same way. */
function saveUnitViews(
  body: UnitViewsIn,
): { views: UnitView[]; deleted: DeletedUnitView[] } | Response {
  const now = new Date();
  let next = unitViews.map((v) => ({ ...v }));
  let deleted = deletedViews.map((v) => ({ ...v }));
  const byId = new Map(next.map((v) => [v.id, v]));
  const deletedById = new Map(deleted.map((v) => [v.id, v]));
  for (const r of body.removed ?? []) {
    const have = byId.get(r.id);
    if (!have) continue;
    if (have.version !== r.version)
      return refusal(
        `the view "${have.name}" changed since you opened it: reload and try again`,
        409,
      );
    const kept: DeletedUnitView = {
      ...have,
      deletedAt: now.toISOString(),
      purgeAfter: new Date(now.getTime() + settings.retentionDays * 86_400_000).toISOString(),
    };
    next = next.filter((v) => v.id !== have.id);
    byId.delete(have.id);
    deleted = [kept, ...deleted.filter((v) => v.id !== have.id)];
    deletedById.set(kept.id, kept);
  }
  for (const r of body.restored ?? []) {
    const gone = deletedById.get(r.id);
    if (!gone || gone.version !== r.version)
      return refusal(
        `the deleted view "${gone?.name ?? r.id}" changed since you opened it: reload and try again`,
        409,
      );
    if (byId.has(r.id))
      return refusal(`the view "${gone.name}" is already back: reload and try again`, 409);
    const { deletedAt: _at, purgeAfter: _until, ...fields } = gone;
    const returned: UnitView = { ...fields, version: gone.version + 1 };
    deleted = deleted.filter((v) => v.id !== r.id);
    deletedById.delete(r.id);
    next.push(returned);
    byId.set(returned.id, returned);
  }
  for (const sent of body.views) {
    const have = byId.get(sent.id);
    const name = sent.name.trim();
    if (!have) {
      if (deletedById.has(sent.id) || sent.version !== 0)
        return refusal(
          `the view "${name}" was deleted since you opened it: reload and try again`,
          409,
        );
      const made = { ...sent, name, version: 1 };
      next.push(made);
      byId.set(made.id, made);
      continue;
    }
    if (sent.version !== have.version && !sameContent(sent, have))
      return refusal(
        `the view "${have.name}" changed since you opened it: reload and try again`,
        409,
      );
    if (sameContent(sent, have)) continue;
    const bumped = { ...sent, name, version: have.version + 1 };
    next.splice(next.indexOf(have), 1, bumped);
    byId.set(bumped.id, bumped);
  }
  if (!body.order) return { views: next, deleted };
  const listed = body.order.flatMap((id) => {
    const one = next.find((v) => v.id === id);
    return one ? [one] : [];
  });
  const named = new Set(listed.map((v) => v.id));
  return { views: [...listed, ...next.filter((v) => !named.has(v.id))], deleted };
}

export function setSettings(patch: Partial<Settings>): Settings {
  settings = { ...settings, ...patch, ...(patch.timezone ? { timezoneSet: true } : {}) };
  return settings;
}

export function handleSettings(
  root: string | undefined,
  method: string,
  one: string | undefined,
  _two: string | undefined,
  _query: URLSearchParams,
  body: Body,
  _seg: string[],
): unknown {
  if (root === 'unit-views') {
    if (method === 'PUT') {
      const saved = saveUnitViews(body as unknown as UnitViewsIn);
      if (saved instanceof Response) return saved;
      unitViews = saved.views;
      deletedViews = saved.deleted;
    }
    return { views: unitViews, deleted: deletedViews };
  }
  if (root === 'brand') return { name: settings.installName, passkeyOrigin: null, ...PLAIN_BRAND };
  if (root === 'settings') {
    if (one === 'organization' && method === 'DELETE') {
      const { name } = body as { name: string };
      if (name !== settings.installName)
        return refusal('Type the organization name exactly as it is shown', 400);
      return { ok: true };
    }
    if (method === 'PUT') setSettings(body as Partial<Settings>);
    return settings;
  }
  return undefined;
}
