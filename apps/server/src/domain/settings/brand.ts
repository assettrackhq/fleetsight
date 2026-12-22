// The organisation's brand as one settings row: read forgivingly, because a row an older build
// wrote must not break the sign-in page, and checked strictly, because an owner should be told
// why a logo or a link was refused rather than watch it vanish.
import {
  BRAND_IMAGE_TYPES,
  type Brand,
  BYTES_PER_KB,
  isHexColour,
  PLAIN_BRAND,
} from '@routly/contract';
import { limits } from '../../config/limits.js';

const IMAGES = ['logo', 'logoDark', 'mark'] as const;
const COLOURS = ['color', 'colorDark'] as const;
const LINKS = ['supportUrl', 'privacyUrl', 'termsUrl'] as const;
const LINES = ['shortName', 'headline', 'welcome', 'supportEmail', 'supportPhone'] as const;

/// `data:<type>;base64,` and nothing else: a remote address would make every sign-in page fetch
/// from wherever an owner once pointed it.
const DATA_URL = /^data:([a-z+/]+);base64,[A-Za-z0-9+/]+=*$/;

const isImage = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const type = DATA_URL.exec(value)?.[1];
  return BRAND_IMAGE_TYPES.includes(type as (typeof BRAND_IMAGE_TYPES)[number]);
};

const isLink = (value: string) => value === '' || /^https?:\/\/\S+$/i.test(value);

export function brandFrom(value: unknown): Brand {
  const raw = (value ?? {}) as Record<string, unknown>;
  const out: Brand = { ...PLAIN_BRAND };
  for (const key of IMAGES) out[key] = isImage(raw[key]) ? raw[key] : null;
  for (const key of COLOURS) {
    const got = raw[key];
    out[key] = typeof got === 'string' && isHexColour(got) ? got.toLowerCase() : null;
  }
  for (const key of [...LINES, ...LINKS]) {
    const got = raw[key];
    if (typeof got === 'string') out[key] = got;
  }
  if (typeof raw.monogram === 'string') out.monogram = raw.monogram;
  if (typeof raw.poweredBy === 'boolean') out.poweredBy = raw.poweredBy;
  return out;
}

/// Base64 carries three bytes in four characters.
const bytesOf = (dataUrl: string) =>
  Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);

/** The stored brand with the fields `asked` names changed, or why one of them was refused. */
export function brandIn(current: Brand, asked: unknown): Brand | { error: string } {
  if (!asked || typeof asked !== 'object') return { error: 'brand is an object' };
  const raw = asked as Record<string, unknown>;
  const next: Brand = { ...current };
  for (const key of IMAGES) {
    if (!(key in raw)) continue;
    const got = raw[key];
    if (got === null) next[key] = null;
    else if (!isImage(got)) return { error: `${key} is a PNG, JPEG, WebP or SVG data URL` };
    else if (bytesOf(got) > limits.brand.imageBytes) {
      return { error: `${key} is over ${Math.round(limits.brand.imageBytes / BYTES_PER_KB)} kB` };
    } else next[key] = got;
  }
  for (const key of COLOURS) {
    if (!(key in raw)) continue;
    const got = raw[key];
    if (got === null) next[key] = null;
    else if (typeof got !== 'string' || !isHexColour(got)) return { error: `${key} is #rrggbb` };
    else next[key] = got.toLowerCase();
  }
  for (const key of [...LINES, ...LINKS]) {
    if (!(key in raw)) continue;
    const got = raw[key];
    if (typeof got !== 'string') return { error: `${key} is text` };
    const line = got.trim();
    if (line.length > limits.brand.longestLine) {
      return { error: `${key} is over ${limits.brand.longestLine} characters` };
    }
    if ((LINKS as readonly string[]).includes(key) && !isLink(line)) {
      return { error: `${key} is an http or https address` };
    }
    next[key] = line;
  }
  if (next.supportEmail && !/^[^\s@]+@[^\s@]+$/.test(next.supportEmail)) {
    return { error: 'supportEmail is an address' };
  }
  if ('monogram' in raw) {
    if (typeof raw.monogram !== 'string') return { error: 'monogram is text' };
    const letters = [...raw.monogram.trim()];
    if (letters.length > 2) return { error: 'a monogram is one or two letters' };
    next.monogram = letters.join('');
  }
  if ('poweredBy' in raw) {
    if (typeof raw.poweredBy !== 'boolean') return { error: 'poweredBy is true or false' };
    next.poweredBy = raw.poweredBy;
  }
  return next;
}

/// An agent is told whether a logo is set, not handed a few hundred kilobytes of base64 it cannot
/// look at. An agent's days are the organization's, UTC when none is set, so `timezone` alone says
/// which they are.
export function settingsForAgents<T extends { brand: Brand; timezoneSet: boolean }>(asked: T) {
  const { timezoneSet: _, ...settings } = asked;
  const marked = (image: string | null) => (image ? 'set' : null);
  const { brand } = settings;
  return {
    ...settings,
    brand: {
      ...brand,
      logo: marked(brand.logo),
      logoDark: marked(brand.logoDark),
      mark: marked(brand.mark),
    },
  };
}
