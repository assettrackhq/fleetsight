import { boolean, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { byOrg, orgId, stamp } from './shared.js';

/**
 * The device's own parameters, under the names docs/devices.md lists, kept only when one changes: a value
 * holds from its `at` until the next row for the same key. Most of them sit still for hours, and
 * a copy on every message was most of what telemetry weighed.
 */
export const sensorChange = pgTable(
  'sensor_change',
  {
    orgId: orgId(),
    ident: text('ident').notNull(),
    key: text('key').notNull(),
    at: stamp('at').notNull(),
    /// False when late intake restored the previous value at a message that omitted this key.
    /// True on a genuine report, including one whose telemetry later reaches retention.
    reported: boolean('reported').notNull().default(true),
    /// A later direct report carried this same value. No report parameters are duplicated.
    confirmedAt: stamp('confirmed_at'),
    /// Null says the key had no value from here on: written where a late message's change has to
    /// end before the messages already stored after it, which never carried the key.
    value: jsonb('value').$type<number | string | boolean>(),
  },
  (t) => [primaryKey({ columns: [t.ident, t.key, t.at, t.orgId] }), byOrg('sensor_change', t)],
);
