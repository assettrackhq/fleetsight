// Everything about how this console looks to the person reading it: the theme, the accent,
// motion, the thousands separator and what the charts do. One key in this browser, one set of
// `data-*` attributes on <html> that styles/theme.css answers, and one hook. A screen never reads
// storage itself, and no part of this asks the server before it paints.

import type { Appearance } from '@routly/contract';
import { PLAIN_APPEARANCE, readAppearanceField } from '@routly/contract/plain';
import { useSyncExternalStore } from 'react';
import { api } from '@/api';
import { setThousands } from '@/format';
import { readLocal, writeLocal } from '@/lib/persist';
import { tokenHex } from '@/styles/tokens';
import { SETTLE_MS } from './settle';

export type { Appearance };

const KEY = 'routly-appearance';

/// Legacy keys the theme and chart switches were split across. Read only when the current key is
/// empty, then written under the current key so the fallback is used once.
const OLD = { theme: 'routly-theme', chart: 'routly-chart-look' };

// The browser chrome follows --background from styles/theme.css; a meta tag cannot read a token,
// so it takes the token's plain hex from styles/tokens.ts, the mirror tokens.test.ts holds to
// theme.css.
const CHROME = {
  light: tokenHex('light', 'background'),
  dark: tokenHex('dark', 'background'),
};

const FIELDS = Object.keys(PLAIN_APPEARANCE) as (keyof Appearance)[];

/**
 * The values this console no longer offers are fixed, whatever a storage or a server answer holds:
 * the contract and its stored rows keep the fields, and the console reads the one fixed value.
 */
export function normalizeAppearance(next: Appearance): Appearance {
  return {
    ...next,
    base: 'neutral',
    radius: 'soft',
    style: next.style === 'hatch' ? 'hatch' : 'plain',
    curve: 'smooth',
    area: true,
    markers: false,
    grid: true,
    labels: false,
  };
}

/**
 * Field by field, so one value this console no longer knows costs only its own field. The contract
 * says what each field may be, which is why there is no second list of the allowed values here.
 */
function parse(stored: string): Appearance {
  let read: Record<string, unknown>;
  try {
    read = JSON.parse(stored) as Record<string, unknown>;
  } catch {
    return normalizeAppearance(PLAIN_APPEARANCE);
  }
  if (!read || typeof read !== 'object') return normalizeAppearance(PLAIN_APPEARANCE);

  const out: Record<string, unknown> = { ...PLAIN_APPEARANCE };
  for (const key of FIELDS) {
    const got = readAppearanceField(key, read[key]);
    if (got !== undefined) out[key] = got;
  }
  return normalizeAppearance(out as Appearance);
}

/// What this browser held before the merge: the theme on its own and the chart switches together.
function fromOldKeys(): string {
  const theme = readLocal(OLD.theme, '');
  const chart = readLocal(OLD.chart, '');
  if (!theme && !chart) return '';
  let charts: Record<string, unknown> = {};
  try {
    charts = chart ? (JSON.parse(chart) as Record<string, unknown>) : {};
  } catch {
    charts = {};
  }
  return JSON.stringify({ ...charts, ...(theme ? { theme } : {}) });
}

const stored = readLocal(KEY, '');
const old = stored ? '' : fromOldKeys();
let look = parse(stored || old);
if (!stored && old) writeLocal(KEY, JSON.stringify(look));
const watching = new Set<() => void>();

const dark = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;

/** `system` is answered here, so the rest of the console only ever sees light or dark. */
const resolved = (next: Appearance) =>
  next.theme === 'system' ? (dark() ? 'dark' : 'light') : next.theme;

function apply(next: Appearance) {
  const root = document.documentElement;
  const mode = resolved(next);
  root.dataset.theme = mode;
  root.dataset.accent = next.accent;
  root.dataset.motion = next.motion;
  root.dataset.chartPalette = next.palette;
  setThousands(next.thousands);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', CHROME[mode]);
}

/** Run before the first render: the stored look belongs on <html> before anything paints. */
export function applyStoredAppearance() {
  apply(look);
  // A tab closed within the settling window would otherwise lose the last change.
  window.addEventListener('pagehide', () => {
    if (later === undefined) return;
    clearTimeout(later);
    later = undefined;
    send();
  });
  // The system's own setting can turn under a console left open overnight.
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (look.theme !== 'system') return;
    look = { ...look };
    apply(look);
    for (const tell of watching) tell();
  });
}

export function setAppearance(change: Partial<Appearance>) {
  look = normalizeAppearance({ ...look, ...change });
  writeLocal(KEY, JSON.stringify(look));
  apply(look);
  for (const tell of watching) tell();
  push();
}

/// What the server was last known to hold. `undefined` means nobody is signed in yet, which is the
/// state the sign-in screen is in: there is no row to write to and no request to make.
let kept: Appearance | null | undefined;
let later: ReturnType<typeof setTimeout> | undefined;

const same = (one: Appearance, two: Appearance | null) =>
  two !== null && FIELDS.every((key) => one[key] === two[key]);

function send() {
  clearTimeout(later);
  later = undefined;
  const sending = look;
  // A look that failed to reach the server is still the look this browser applies; the next
  // change sends it again, because `kept` is only moved on an answer.
  api.put('/auth/appearance', sending).then(
    () => {
      kept = sending;
    },
    () => {},
  );
}

function push() {
  if (kept === undefined) return;
  clearTimeout(later);
  later = undefined;
  if (same(look, kept)) return;
  later = setTimeout(send, SETTLE_MS);
}

/**
 * The look the signed-in person has saved, from `me`. A null row means they never saved one, and
 * this browser may already be set up: its look goes up rather than being overwritten by defaults.
 */
export function adoptAppearance(saved: Appearance | null) {
  kept = saved === null ? null : normalizeAppearance(saved);
  clearTimeout(later);
  later = undefined;
  if (saved === null) {
    push();
    return;
  }
  look = normalizeAppearance(saved);
  writeLocal(KEY, JSON.stringify(look));
  apply(look);
  for (const tell of watching) tell();
}

/// Signing out leaves nowhere to write: the browser keeps its look, the next person's `me` decides.
export function forgetAppearanceRow() {
  clearTimeout(later);
  later = undefined;
  kept = undefined;
}

/// Whether this console should hold still. `system` is the one value that asks the operating
/// system; anything reading the OS directly would answer the other two wrongly.
export const stillness = () =>
  look.motion === 'system'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : look.motion === 'none';

export function useAppearance(): Appearance {
  return useSyncExternalStore(
    (tell) => {
      watching.add(tell);
      return () => watching.delete(tell);
    },
    () => look,
  );
}

/// Light or dark as it is actually drawn, for the few places that must branch in JavaScript: the
/// map's own styles, a canvas, an embedded frame.
export function useThemeMode(): 'light' | 'dark' {
  return resolved(useAppearance());
}
