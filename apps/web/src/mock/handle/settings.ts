import { PLAIN_BRAND } from '@routly/contract';
import { DEFAULT_LETTERS } from '@routly/contract/plain';
import type { Settings, UnitView, UnitViewsIn } from '@/api';
import { TYPES } from '../fixtures';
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
  eventTypes: [...TYPES],
};

let unitViews: UnitView[] = [];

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
function saveUnitViews(body: UnitViewsIn): UnitView[] | Response {
  const next = unitViews.map((v) => ({ ...v }));
  const byId = new Map(next.map((v) => [v.id, v]));
  for (const r of body.removed ?? []) {
    const have = byId.get(r.id);
    if (have && have.version !== r.version)
      return refusal(
        `the view "${have.name}" changed since you opened it: reload and try again`,
        409,
      );
  }
  for (const sent of body.views) {
    const have = byId.get(sent.id);
    const name = sent.name.trim();
    if (!have) {
      if (sent.version !== 0)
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
  const removed = new Set((body.removed ?? []).map((r) => r.id));
  const kept = next.filter((v) => !removed.has(v.id));
  if (!body.order) return kept;
  const listed = body.order.flatMap((id) => {
    const one = kept.find((v) => v.id === id);
    return one ? [one] : [];
  });
  const named = new Set(listed.map((v) => v.id));
  return [...listed, ...kept.filter((v) => !named.has(v.id))];
}

export function setSettings(patch: Partial<Settings>): Settings {
  settings = { ...settings, ...patch, ...(patch.timezone ? { timezoneSet: true } : {}) };
  return settings;
}

export function handleSettings(
  root: string | undefined,
  method: string,
  _one: string | undefined,
  _two: string | undefined,
  _query: URLSearchParams,
  body: Body,
  _seg: string[],
): unknown {
  if (root === 'unit-views') {
    if (method === 'PUT') {
      const saved = saveUnitViews(body as unknown as UnitViewsIn);
      if (saved instanceof Response) return saved;
      unitViews = saved;
    }
    return { views: unitViews };
  }
  if (root === 'brand') return { name: settings.installName, passkeyOrigin: null, ...PLAIN_BRAND };
  if (root === 'settings') {
    if (method === 'PUT') setSettings(body as Partial<Settings>);
    return settings;
  }
  return undefined;
}
