// Who may do what, and the one password rule: the table the server refuses by and the console
// greys buttons out from. No zod in here, so the console can read it before anything is parsed.

/// Three roles, and the order is the hierarchy: an owner may do what an operator may.
export const ROLES = ['owner', 'operator', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Every action by name, which is what a client may be told about. Twenty-nine of them cover the
 * product, which is few enough that a role stays something a person can hold in their head, and the
 * rule that shapes the list is that video is the sensitive thing here: a viewer may watch and read
 * and take no copy, an operator works the fleet, and only an owner hands out access or changes what
 * the install itself is. Drivers are personal data of another kind: an operator keeps them, a viewer
 * sees none of them.
 */
export const ACTIONS = [
  'organization.delete',
  'card.write',
  'video.watch',
  'video.record',
  'media.download',
  'media.share',
  'media.hold',
  'media.delete',
  'sd.request',
  'unit.control',
  'unit.output',
  'unit.configure',
  'commands.template.write',
  'report.run',
  'report.save',
  'settings.write',
  'sensors.write',
  'zones.write',
  'alerts.read',
  'alerts.write',
  'drivers.read',
  'drivers.write',
  'drivers.message',
  'tacho.read',
  'tacho.upload',
  'tacho.export',
  'users.write',
  'keys.write',
  'audit.read',
] as const;
export type Action = (typeof ACTIONS)[number];

/**
 * Which roles hold each action. The server is still what refuses a call, but the table is one
 * table: the console greys a button out from it, the server answers from it, and neither can come
 * to a different conclusion about the same role.
 */
export const ALLOW: Record<Action, Role[]> = {
  'organization.delete': ['owner'],
  'card.write': ['owner', 'operator'],
  'video.watch': ['owner', 'operator', 'viewer'],
  'video.record': ['owner', 'operator'],
  'media.download': ['owner', 'operator'],
  'media.share': ['owner', 'operator'],
  'media.hold': ['owner', 'operator'],
  'media.delete': ['owner'],
  'sd.request': ['owner', 'operator'],
  'unit.control': ['owner', 'operator'],
  'unit.output': ['owner'],
  'unit.configure': ['owner'],
  'commands.template.write': ['owner', 'operator'],
  'report.run': ['owner', 'operator', 'viewer'],
  'report.save': ['owner', 'operator'],
  'settings.write': ['owner'],
  'sensors.write': ['owner'],
  'zones.write': ['owner'],
  'alerts.read': ['owner', 'operator', 'viewer'],
  'alerts.write': ['owner'],
  'drivers.read': ['owner', 'operator'],
  'drivers.write': ['owner', 'operator'],
  'drivers.message': ['owner', 'operator'],
  'tacho.read': ['owner', 'operator'],
  'tacho.upload': ['owner', 'operator'],
  'tacho.export': ['owner', 'operator'],
  'users.write': ['owner'],
  'keys.write': ['owner'],
  'audit.read': ['owner'],
};

/** The one question. Everything else here is the answer's data. */
export const can = (role: Role, act: Action) => ALLOW[act].includes(role);

/** What a role may do, in the order of the table, for the console and the journal. */
export const allowedOf = (role: Role) => ACTIONS.filter((act) => can(role, act));

/**
 * The ceiling: what a key may ever reach, whatever its own set says. Read the fleet, review a card,
 * pull footage, share a clip, run and save a report, change the install's settings, draw a zone,
 * read and write alerts, read the audit log. Everything else stays outside it whatever role the key
 * carries, and three of those on principle: `keys.write` would let a key mint itself a wider one,
 * `users.write` would let it lock its owner out of the console, and `media.delete` would let it
 * destroy the evidence the product exists to keep.
 */
export const KEY_ACTIONS: readonly Action[] = [
  'card.write',
  'sd.request',
  'media.share',
  'report.run',
  'report.save',
  'settings.write',
  'zones.write',
  'alerts.read',
  'alerts.write',
  'audit.read',
];

/** The widest set a key of this role may be given: the ceiling narrowed to what the role allows. */
export const keyCeiling = (role: Role): Action[] => KEY_ACTIONS.filter((act) => can(role, act));

/// The shortest password any form takes: a new one, a reset, an invite accepted, the CLI's seed.
export const PASSWORD_MIN = 12;
