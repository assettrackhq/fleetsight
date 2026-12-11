// The handful of values an owner can change. Everything is one row in `setting`, so adding one
// is a key and not a migration.
import {
  type Brand,
  EVENT_TYPES,
  LEVELS,
  type Letters,
  type Level,
} from '@fleetsight-core/contract';
import { eq } from 'drizzle-orm';
import { can, type Role } from '../../access/rbac.js';
import { env } from '../../config/env.js';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { event, setting, user } from '../../db/schema.js';
import { isZone } from '../../reports/day.js';
import { brandFrom, brandIn } from './brand.js';
import { checkLetters, lettersFrom, lettersToStore } from './lettersStore.js';

const DEFAULTS = {
  installName: 'FleetSight Core',
  retentionDays: env.retentionDays,
  timezone: 'UTC',
  distance: 'km',
  sharing: { defaultExpiryDays: limits.shares.defaultDays, whoMayShare: ['owner', 'operator'] },
} as const;

/**
 * Which alarms become work. An empty `types` list means every type: a fresh install must not
 * quietly drop an event nobody has told it to ignore.
 */
export type Intake = {
  types: string[];
  minSeverity: number;
  defaultAssigneeId: string | null;
  levels: Record<string, Level>;
};

const NO_FILTER: Intake = { types: [], minSeverity: 0, defaultAssigneeId: null, levels: {} };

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
  timezone: string;
  distance: 'km' | 'mi';
  retentionDays: number;
  intake: Intake;
  sharing: Sharing;
  letters: Letters;
  brand: Brand;
  brandSetUp: boolean;
};

/// A write names only the brand fields it changes; every other key is replaced whole.
export type SettingsChange = Omit<Partial<Settings>, 'brand'> & { brand?: Partial<Brand> };

/// One JSON row, so a value an older version wrote may be missing a key or hold the wrong shape.
/// Ingest reads this on every batch, so each field falls back rather than throwing there.
function intakeFrom(value: unknown): Intake {
  const raw = (value ?? {}) as Record<string, unknown>;
  return {
    types: Array.isArray(raw.types) ? raw.types.filter((t) => typeof t === 'string') : [],
    minSeverity: typeof raw.minSeverity === 'number' ? raw.minSeverity : 0,
    defaultAssigneeId:
      typeof raw.defaultAssigneeId === 'string' && raw.defaultAssigneeId
        ? raw.defaultAssigneeId
        : null,
    levels: levelsFrom(raw.levels),
  };
}

const isLevel = (value: unknown): value is Level => LEVELS.includes(value as Level);

function levelsFrom(value: unknown): Record<string, Level> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(value).filter(([, level]) => isLevel(level)));
}

/// Same forgiving read as `intakeFrom`, and the same reason: one JSON row written by an older
/// version, read on a path that must not throw. A role this build does not grant is dropped here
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

/** The zone this install's days are drawn in: what today is, and where a named day begins and ends. */
export const installZone = async (): Promise<string> => (await readSettings()).timezone;

export async function readSettings(): Promise<Settings> {
  const stored = new Map(
    (await db.select(columns(setting)).from(setting)).map((row) => [row.key, row.value]),
  );
  return {
    installName: String(stored.get('installName') ?? DEFAULTS.installName),
    fleetName: String(stored.get('fleetName') ?? stored.get('installName') ?? DEFAULTS.installName),
    timezone: String(stored.get('timezone') ?? DEFAULTS.timezone),
    distance: stored.get('distance') === 'mi' ? 'mi' : 'km',
    retentionDays: Number(stored.get('retentionDays') ?? DEFAULTS.retentionDays),
    intake: stored.has('intake') ? intakeFrom(stored.get('intake')) : NO_FILTER,
    sharing: stored.has('sharing') ? sharingFrom(stored.get('sharing')) : NO_SHARING,
    letters: lettersFrom(stored.get('letters')),
    brand: brandFrom(stored.get('brand')),
    brandSetUp: stored.get('brandSetUp') === true,
  };
}

/** The default assignee cannot outlive the account: a card dealt to nobody is a card lost. */
export async function clearDefaultAssignee(userId: string): Promise<void> {
  const { intake } = await readSettings();
  if (intake.defaultAssigneeId !== userId) return;
  await write('intake', { ...intake, defaultAssigneeId: null });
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

async function intakeIn(
  asked: Settings['intake'],
): Promise<Settings['intake'] | { error: string }> {
  const intake = intakeFrom(asked);
  const raw = (asked as { levels?: unknown }).levels;
  const wrong = raw && typeof raw === 'object' && Object.values(raw).find((one) => !isLevel(one));
  if (wrong !== undefined && wrong !== false) {
    return { error: `a level is one of ${LEVELS.join(', ')}, not ${String(wrong)}` };
  }
  if (!Number.isInteger(intake.minSeverity) || intake.minSeverity < 0) {
    return { error: 'minSeverity must be a whole number, 0 or more' };
  }
  /// Checked here and nowhere else: ingest writes this id onto every card it creates, and a
  /// foreign key that does not resolve would fail the whole batch.
  if (
    intake.defaultAssigneeId &&
    !(await db.select(columns(user)).from(user).where(eq(user.id, intake.defaultAssigneeId)))[0]
  ) {
    return { error: 'no such person' };
  }
  return intake;
}

/**
 * An owner's change, checked whole before any of it is kept, so a refused field never leaves the
 * fields before it written. Every key is optional; one that is absent keeps what is stored.
 */
export async function updateSettings(body: SettingsChange): Promise<Settings | { error: string }> {
  const letters =
    body.letters === undefined
      ? undefined
      : checkLetters(body.letters, (await readSettings()).letters);
  if (typeof letters === 'string') return { error: letters };
  const writes: [string, unknown][] = [];
  if (body.brand !== undefined) {
    const brand = brandIn((await readSettings()).brand, body.brand);
    if ('error' in brand) return brand;
    writes.push(['brand', brand]);
  }
  if (typeof body.brandSetUp === 'boolean') writes.push(['brandSetUp', body.brandSetUp]);
  if (typeof body.installName === 'string')
    writes.push(['installName', body.installName.slice(0, limits.text.longestName)]);
  if (typeof body.fleetName === 'string')
    writes.push(['fleetName', body.fleetName.slice(0, limits.text.longestName)]);
  if (typeof body.timezone === 'string') {
    if (!isZone(body.timezone)) return { error: `no such time zone: ${body.timezone}` };
    writes.push(['timezone', body.timezone]);
  }
  if (body.distance !== undefined) {
    if (body.distance !== 'km' && body.distance !== 'mi') return { error: 'distance is km or mi' };
    writes.push(['distance', body.distance]);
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
  if (body.intake) {
    const intake = await intakeIn(body.intake);
    if ('error' in intake) return intake;
    writes.push(['intake', intake]);
  }
  if (letters) writes.push(['letters', lettersToStore(letters)]);
  await db.transaction(async () => {
    for (const [key, value] of writes) await write(key, value);
    if (
      !(await db.select(columns(setting)).from(setting).where(eq(setting.key, 'installName')))[0]
    ) {
      await write('installName', DEFAULTS.installName);
    }
  });
  return await readSettings();
}

/// The cameras' own types and every other one this install has stored, the known ones first.
export async function eventTypes(): Promise<string[]> {
  const stored = await db.selectDistinct({ type: event.type }).from(event);
  const others = stored
    .map((row) => row.type)
    .filter((type) => !(EVENT_TYPES as readonly string[]).includes(type));
  return [...EVENT_TYPES, ...others.sort()];
}
