import { DEFAULT_LETTERS, PLAIN_BRAND } from '@routly/contract';
import type { Settings, UnitView } from '@/api';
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
    if (method === 'PUT') unitViews = (body as { views: UnitView[] }).views;
    return { views: unitViews };
  }
  if (root === 'brand') return { name: settings.installName, passkeyOrigin: null, ...PLAIN_BRAND };
  if (root === 'settings') {
    if (method === 'PUT') setSettings(body as Partial<Settings>);
    return settings;
  }
  return undefined;
}
