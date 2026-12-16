import { type Brand, DEFAULT_LETTERS, PLAIN_BRAND } from '@fleetsight/contract';
import type { Settings, UnitView } from '@/api';
import { TYPES } from '../fixtures';
import type { Body } from './index.js';

export let settings: Settings = {
  installName: 'Demo fleet · Miami',
  fleetName: 'Demo fleet',
  timezone: 'America/New_York',
  distance: 'mi',
  retentionDays: 30,
  camera: {
    host: 'fleet.example.com',
    jt808: 7611,
    teltonika: 5027,
    attachments: 7612,
    video: 1078,
    ftp: 21,
    ftpPassive: '30000-30100',
  },
  mail: { configured: false, from: '', link: '' },
  sharing: { defaultExpiryDays: 7, whoMayShare: ['owner', 'operator'] },
  letters: DEFAULT_LETTERS,
  brand: PLAIN_BRAND,
  // The demo opens on the fleet, not on the first-visit brand setup.
  brandSetUp: true,
  unitsLocked: false,
  eventTypes: [...TYPES],
};

let unitViews: UnitView[] = [];

export function setSettings(
  patch: Omit<Partial<Settings>, 'brand'> & { brand?: Partial<Brand> },
): Settings {
  settings = { ...settings, ...patch, brand: { ...settings.brand, ...patch.brand } };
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
  if (root === 'brand') return { name: settings.installName, ...settings.brand };
  if (root === 'settings') {
    if (method === 'PUT') setSettings(body as Partial<Settings>);
    return settings;
  }
  return undefined;
}
