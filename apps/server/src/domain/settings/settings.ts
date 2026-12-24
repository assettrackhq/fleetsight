// The handful of values an owner can change. Everything is one row in `setting`, so adding one
// is a key and not a migration.
import { type Brand, EVENT_TYPES, isZone, type Letters } from '@routly/contract';
import { eq, inArray } from 'drizzle-orm';
import { can, type Role } from '../../access/rbac.js';
import { env } from '../../config/env.js';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { event, setting } from '../../db/schema.js';
import { brandFrom } from './brand.js';
import { checkLetters, lettersFrom, lettersToStore } from './lettersStore.js';

export const defaultInstallName = 'Routly Core';

const DEFAULTS = {
  installName: defaultInstallName,
  retentionDays: env.retentionDays,
  timezone: 'UTC',
  sharing: { defaultExpiryDays: limits.shares.defaultDays, whoMayShare: ['owner', 'operator'] },
} as const;

/**
 * How long a share link lasts by default, and which roles may make one at all. The roles here can
 * only narrow `rbac`: that table is still the answer, so an install may stop its operators sharing
 * but cannot hand the right to a viewer.
 */
export type Sharing = { defaultExpiryDays: number; whoMayShare: Role[] };

const NO_SHARING: Sharing = {
  defaultExpiryDays: DEFAULTS.sharing.defaultExpiryDays,
  whoMayShare: [...DEFAULTS.sharing.whoMayShare],
};

export type Settings = {
  installName: string;
  /// What the fleet is called on screen, which is not what the install is called. Until an owner
  /// says otherwise the two are the same, so a fresh install shows a name rather than a blank.
  fleetName: string;
  /// `UTC` while no zone was ever picked, which `timezoneSet` tells from a UTC somebody chose.
  timezone: string;
  timezoneSet: boolean;
  retentionDays: number;
  sharing: Sharing;
  letters: Letters;
  brand: Brand;
  /// Written by whoever provides the install, never through a settings write: see fleet/locked.ts.
  unitsLocked: boolean;
};

/// The brand is read for /v1/brand and letters but is not written from here, and `timezoneSet`
/// follows from writing a zone.
export type SettingsChange = Omit<Partial<Settings>, 'brand' | 'timezoneSet'>;

/// One JSON row, so a value an older version wrote may be missing a key or hold the wrong shape,
/// read on a path that must not throw. A role this build does not grant is dropped here
/// rather than refused, because what is stored was legal when it was stored.
function sharingFrom(value: unknown): Sharing {
  const raw = (value ?? {}) as Record<string, unknown>;
  const days = Number(raw.defaultExpiryDays);
  const who = Array.isArray(raw.whoMayShare) ? raw.whoMayShare : NO_SHARING.whoMayShare;
  return {
    defaultExpiryDays:
      Number.isInteger(days) && days >= 1 && days <= limits.shares.mostDays
        ? days
        : NO_SHARING.defaultExpiryDays,
    whoMayShare: (who as Role[]).filter((role) => can(role, 'media.share')),
  };
}

/**
 * Whether this install lets a role share at all. `rbac` has already said the role may; this says
 * whether the owner has turned it off since. Both are asked, in that order, wherever a link is made.
 */
export async function mayShare(role: Role): Promise<boolean> {
  return (await readSettings()).sharing.whoMayShare.includes(role);
}

/** The organization's zone and whether one was stored; `timezoneSet` tells a chosen UTC from none. */
export type ZoneSetting = { timezone: string; timezoneSet: boolean };

/**
 * The organization's zone: jobs, schedules, letters, tachograph days, MCP and public links use it.
 * A caller that needs only the zone reads that one row, not every setting there is.
 */
export async function readZone(): Promise<ZoneSetting> {
  const rows = await db
    .select({ value: setting.value })
    .from(setting)
    .where(eq(setting.key, 'timezone'));
  return {
    timezone: String(rows[0]?.value ?? DEFAULTS.timezone),
    timezoneSet: rows.length > 0,
  };
}

/** The organization's zone alone, for callers that need the zone and not whether it was set. */
export async function installZone(): Promise<string> {
  return (await readZone()).timezone;
}

/**
 * What one ingest batch or sweep asks of the settings: the zone its alerts fire in, and the
 * retention that bounds a recompute and how long a clip's file is kept. Read once and handed down,
 * so a batch reads the table once rather than at each step that wants one of the two.
 */
export type RunSettings = { timezone: string; retentionDays: number };

export async function readRunSettings(): Promise<RunSettings> {
  const rows = await db
    .select({ key: setting.key, value: setting.value })
    .from(setting)
    .where(inArray(setting.key, ['timezone', 'retentionDays']));
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  return {
    timezone: String(stored.get('timezone') ?? DEFAULTS.timezone),
    retentionDays: Number(stored.get('retentionDays') ?? DEFAULTS.retentionDays),
  };
}

export async function readSettings(): Promise<Settings> {
  return settingsFrom(await db.select(columns(setting)).from(setting));
}

function settingsFrom(rows: { key: string; value: unknown }[]): Settings {
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  return {
    installName: String(stored.get('installName') ?? DEFAULTS.installName),
    fleetName: String(stored.get('fleetName') ?? stored.get('installName') ?? DEFAULTS.installName),
    timezone: String(stored.get('timezone') ?? DEFAULTS.timezone),
    timezoneSet: stored.has('timezone'),
    retentionDays: Number(stored.get('retentionDays') ?? DEFAULTS.retentionDays),
    sharing: stored.has('sharing') ? sharingFrom(stored.get('sharing')) : NO_SHARING,
    letters: lettersFrom(stored.get('letters')),
    brand: brandFrom(stored.get('brand')),
    unitsLocked: stored.get('unitsLocked') === true,
  };
}

async function write(key: string, value: unknown): Promise<void> {
  await db
    .insert(setting)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [setting.orgId, setting.key],
      set: { value, updatedAt: new Date() },
    });
}

function sharingIn(asked: Settings['sharing']): Settings['sharing'] | { error: string } {
  const days = Number(asked.defaultExpiryDays);
  if (!Number.isInteger(days) || days < 1 || days > limits.shares.mostDays) {
    return { error: `a link lasts between 1 and ${limits.shares.mostDays} days` };
  }
  const who = Array.isArray(asked.whoMayShare) ? asked.whoMayShare : [];
  /// Refused here, unlike a stored value, which is only dropped: an owner ticking a box that
  /// cannot do anything should be told so rather than watch the tick disappear on reload.
  const wrong = who.find((role) => !can(role, 'media.share'));
  if (wrong) return { error: `a ${wrong} never shares a clip` };
  return { defaultExpiryDays: days, whoMayShare: [...new Set(who)] };
}

export async function updateSettings(body: SettingsChange): Promise<Settings | { error: string }> {
  const done = await changeSettings(body);
  return 'error' in done ? done : done.saved;
}

/**
 * An owner's change, checked whole before any of it is kept, so a refused field never leaves the
 * fields before it written. Every key is optional; one that is absent keeps what is stored.
 * `changed` names the settings whose value moved, which is what the audit row records.
 */
export async function changeSettings(
  body: SettingsChange,
): Promise<{ saved: Settings; changed: (keyof Settings)[] } | { error: string }> {
  const letters =
    body.letters === undefined
      ? undefined
      : checkLetters(body.letters, (await readSettings()).letters);
  if (typeof letters === 'string') return { error: letters };
  const writes: [string, unknown][] = [];
  for (const key of ['installName', 'fleetName'] as const) {
    const name = body[key];
    if (typeof name !== 'string') continue;
    if (name.length > limits.text.longestName)
      return { error: `${key} is at most ${limits.text.longestName} characters` };
    writes.push([key, name]);
  }
  if (typeof body.timezone === 'string') {
    if (!isZone(body.timezone)) return { error: `no such time zone: ${body.timezone}` };
    writes.push(['timezone', body.timezone]);
  }
  if (body.sharing) {
    const sharing = sharingIn(body.sharing);
    if ('error' in sharing) return sharing;
    writes.push(['sharing', sharing]);
  }
  if (typeof body.retentionDays === 'number') {
    if (body.retentionDays < 1 || body.retentionDays > limits.retention.mostDays) {
      return { error: `retention must be between 1 and ${limits.retention.mostDays} days` };
    }
    writes.push(['retentionDays', Math.round(body.retentionDays)]);
  }
  if (letters) writes.push(['letters', lettersToStore(letters)]);
  return await db.transaction(async () => {
    /// Locked so two writes at once each compare against what the other left, and neither
    /// records the other's field as its own.
    const before = settingsFrom(await db.select(columns(setting)).from(setting).for('update'));
    for (const [key, value] of writes) await write(key, value);
    if (
      !(await db.select(columns(setting)).from(setting).where(eq(setting.key, 'installName')))[0]
    ) {
      await write('installName', DEFAULTS.installName);
    }
    const saved = await readSettings();
    const moved = (Object.keys(saved) as (keyof Settings)[]).filter(
      (key) => JSON.stringify(before[key]) !== JSON.stringify(saved[key]),
    );
    /// Picking UTC for the first time moves only `timezoneSet`, and is a change of the zone.
    const changed = new Set(moved.map((key) => (key === 'timezoneSet' ? 'timezone' : key)));
    return { saved, changed: [...changed] };
  });
}

/// The cameras' own types and every other one this install has stored, the known ones first.
export async function eventTypes(): Promise<string[]> {
  const stored = await db.selectDistinct({ type: event.type }).from(event);
  const others = stored
    .map((row) => row.type)
    .filter((type) => !(EVENT_TYPES as readonly string[]).includes(type));
  return [...EVENT_TYPES, ...others.sort()];
}
