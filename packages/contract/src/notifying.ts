// Where one person wants an alarm to reach them, and which alarms are worth it. Beside
// `appearance` and for the same reason: it belongs to the reader, not to the install, so it is not
// part of `/v1/settings` and rides on `me`. Unlike `appearance` the server does read inside it —
// the letter the sweep writes picks its recipients from here.

import { z } from 'zod';
import { POSTS } from './plain/notifying.js';
import { answer, isoDate } from './primitives.js';

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time of day as HH:MM');

/**
 * Hours in which nothing reaches this person, read in their own zone rather than the install's: a
 * night is where the person sleeps. `from` after `to` runs over midnight; the same time is no quiet
 * at all. Letters held back go out as one when the hours end.
 */
export const quietHours = answer({
  from: clock,
  to: clock,
  zone: z.string(),
  /// A critical alarm still comes through, once, and is not repeated in the morning's letter.
  letCritical: z.boolean(),
}).meta({ id: 'QuietHours' });
export type QuietHours = z.infer<typeof quietHours>;

/**
 * One thing this person stopped hearing about: a unit, a type, or a type on one unit. Both null is
 * everything. `until` null lasts until it is taken off.
 */
export const mute = answer({
  unitId: z.string().nullable(),
  type: z.string().nullable(),
  until: isoDate.nullable(),
}).meta({ id: 'Mute' });
export type Mute = z.infer<typeof mute>;

export const notifying = answer({
  /// A notification from the browser itself, pushed to it even with no console tab open. The
  /// browser asks for the permission; this only says whether the person wants one at all.
  desktop: z.boolean(),
  mail: z.enum(POSTS),
  /// Nothing milder than this reaches this person, however the install carded it.
  atLeast: z.number().int().min(0).max(10),
  /// Which event types this person is told about. Empty filters nothing.
  types: z.array(z.string()),
  /// Unit groups this person looks after. Empty is the whole fleet; a unit in no group is then
  /// nobody's alarm, which is what asking for groups means.
  groups: z.array(z.string()),
  quiet: quietHours.nullable(),
  mutes: z.array(mute),
}).meta({ id: 'Notifying' });
export type Notifying = z.infer<typeof notifying>;
