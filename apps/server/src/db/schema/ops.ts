import { API_RESULTS, AUDIT_ACTOR_KINDS } from '@routly/contract';
import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { currentOrg } from '../org.js';
import { user } from './access.js';
import { byOrg, orgId, type Row, stamp } from './shared.js';

/// Each organisation keeps its own settings under the same names.
export const setting = pgTable(
  'setting',
  {
    orgId: orgId(),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

/**
 * The interval engine's own working memory, one row per device and calculator: whatever a
 * calculator must remember between runs (an open trip, a last-seen value), scoped to a device.
 */
export const calcState = pgTable(
  'calc_state',
  {
    orgId: orgId(),
    deviceKey: text('device_key').notNull(),
    name: text('name').notNull(),
    state: jsonb('state').notNull(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
    /// The engine hands over a TTL with every write, so a row past it reads as absent:
    /// resuming a machine from last month's state is worse than starting cold.
    expiresAt: stamp('expires_at'),
  },
  (t) => [primaryKey({ columns: [t.deviceKey, t.name] }), byOrg('calc_state', t)],
);

/**
 * A dispatcher's saved wall: which vehicle and channel sits in each tile. Private to whoever
 * saved it, because a layout is one person's habit and not a setting for the whole install.
 */
export const layout = pgTable(
  'layout',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /// Sixteen tiles at the most, each one a vehicle, a channel and how wide it sits. The
    /// console's own tile ids are not stored: it makes fresh ones every time it applies a wall.
    tiles: jsonb('tiles').notNull().$type<{ vehicleId: string; channel: number; span: 1 | 2 }[]>(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('layout_user').on(t.userId, t.name), byOrg('layout', t)],
);

/**
 * What was done, by whom, to what: written for the things somebody would later have to answer
 * for. Nothing here is ever updated, and the action a row records never deletes it; only the
 * install's own retention does, by `FS_AUDIT_DAYS`.
 */
export const audit = pgTable(
  'audit',
  {
    /// No foreign key, so the log outlives an organisation that is purged.
    orgId: text('org_id').notNull().$defaultFn(currentOrg),
    id: text('id').primaryKey(),
    at: stamp('at').notNull().defaultNow(),
    /// Null when nobody was signed in: a share link is opened by a stranger, and that is
    /// exactly the row worth keeping.
    actorId: text('actor_id'),
    actorName: text('actor_name').notNull().default(''),
    /// The page splits people from agents by this, never by the name.
    actorKind: text('actor_kind', { enum: AUDIT_ACTOR_KINDS }).notNull().default('person'),
    action: text('action').notNull(),
    target: text('target').notNull().default(''),
    detail: jsonb('detail').notNull().default({}),
    ip: text('ip').notNull().default(''),
  },
  (t) => [
    index('audit_at').on(t.at),
    index('audit_action').on(t.action, t.at),
    index('audit_target').on(t.target, t.at),
    byOrg('audit', t),
  ],
);

/// One row per tool call, resource read or refused request of an API key. No foreign key to the key:
/// the owner's name is kept as it was, and the row lives only as long as the retention.
export const apiRequest = pgTable(
  'api_request',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    at: stamp('at').notNull().defaultNow(),
    keyId: text('key_id').notNull(),
    ownerId: text('owner_id'),
    ownerName: text('owner_name').notNull().default(''),
    name: text('name').notNull(),
    result: text('result', { enum: API_RESULTS }).notNull(),
    code: text('code'),
    ms: integer('ms').notNull(),
    ip: text('ip').notNull().default(''),
    /// ISO 3166 alpha-2 as the database read it at the time; null is unknown.
    country: text('country'),
    userAgent: text('user_agent').notNull().default(''),
  },
  (t) => [
    index('api_request_at').on(t.orgId, t.at),
    index('api_request_key').on(t.orgId, t.keyId, t.at),
  ],
);

/// A deleted record kept whole until it is restored or its days are up: the row and the rows that
/// hang on it, as they were, so a restore puts back the same ids.
export const trash = pgTable(
  'trash',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    recordId: text('record_id').notNull(),
    label: text('label').notNull().default(''),
    /// Table name to rows (`to_jsonb` of each), the record's own table first.
    rows: jsonb('rows').$type<Record<string, Record<string, unknown>[]>>().notNull(),
    /// No foreign key: the person may be gone before the record is.
    deletedBy: text('deleted_by'),
    deletedByName: text('deleted_by_name').notNull().default(''),
    deletedAt: stamp('deleted_at').notNull().defaultNow(),
    purgeAfter: stamp('purge_after').notNull(),
  },
  (t) => [
    byOrg('trash', t),
    index('trash_purge').on(t.purgeAfter),
    index('trash_record').on(t.kind, t.recordId),
  ],
);
export type TrashRow = typeof trash.$inferSelect;

/**
 * What a camera's SIM has moved, per UTC day and organisation. Keyed by ident and not by vehicle:
 * the bytes belong to the camera, which reports before anybody fits it to one, and a refitted
 * vehicle starts fresh. A camera that changes org mid-day has a row in each, each holding the
 * gateway's running total for that day as that org last received it.
 */
export const dataUsage = pgTable(
  'data_usage',
  {
    orgId: orgId(),
    ident: text('ident').notNull(),
    day: text('day').notNull(),
    bytes: bigint('bytes', { mode: 'number' }).notNull().default(0),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  // The org leads the key: a camera that moves to another org mid-day starts that org's row,
  // where an update across orgs would hit a row the new one may not see and fail the whole batch.
  (t) => [primaryKey({ columns: [t.orgId, t.ident, t.day] }), byOrg('data_usage', t)],
);

/**
 * What a write has already answered, under the `idempotencyKey` its caller sent. An agent that loses
 * the reply and asks again is handed the first answer back instead of pulling a second clip or making
 * a second link. No secret is kept here: a share's one-time password is dropped on the way in, so a
 * replay says the link exists and that the password was shown once.
 */
export const toolCall = pgTable(
  'tool_call',
  {
    orgId: orgId(),
    /// The tool, the key that called it and the caller's own idempotencyKey, joined: two keys may use
    /// the same word for different work, and one key may use the same word for two tools.
    id: text('id').primaryKey(),
    tool: text('tool').notNull(),
    /// The call this answer belongs to, in fixed field order. One key sent with two different calls
    /// is a mistake worth refusing: the alternative is answering the second call with the first's
    /// result, which looks like success and is not.
    shape: text('shape').notNull(),
    answer: jsonb('answer').notNull().$type<Record<string, unknown>>(),
    at: stamp('at').notNull().defaultNow(),
  },
  /// Retention sweeps by age, and a ledger of receipts is the one table that grows for every call.
  (t) => [index('tool_call_at').on(t.at), byOrg('tool_call', t)],
);

/**
 * Gateway batches taken and not yet applied. The route answers once its row is here; the intake
 * job applies the rows oldest first and deletes each when the engine has had it. A process that
 * stops between the two applies that batch again on start, which the keys make harmless.
 */
export const batchQueue = pgTable(
  'batch_queue',
  {
    orgId: orgId(),
    /// The order batches are applied in, which is the order they arrived in.
    seq: bigint('seq', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    batch: jsonb('batch').notNull(),
    /// The idents the batch speaks of. A batch waiting for its next try holds back only the batches
    /// behind it that share one of these, so one unit's bad batch does not stop the fleet's.
    units: text('units').array().notNull().default(sql`'{}'`),
    receivedAt: stamp('received_at').notNull().defaultNow(),
    /// Tries begun, counted before each one starts: a try that takes the process down counts too.
    tries: integer('tries').notNull().default(0),
    /// After a failed try the batch waits this long before the next, growing with each try, so the
    /// tries are spread over minutes rather than spent on the runs a busy gateway asks for.
    retryAt: stamp('retry_at'),
    /// Set once a batch has failed `FS_INTAKE_MOST_TRIES` times. The job passes it by so the ones
    /// behind it go in, and it stays, with its error, until retention takes it.
    failedAt: stamp('failed_at'),
    error: text('error'),
    /// Written in the transaction that stores the batch's rows: what is still owed once they are in
    /// (the engine, the notifications, the pulls it finished). A row that has it is not applied
    /// again, because a second apply finds every row there and would owe nothing.
    owed: jsonb('owed'),
  },
  (t) => [index('batch_queue_failed').on(t.failedAt), byOrg('batch_queue', t)],
);

export type Layout = Row<typeof layout>;

/**
 * Street addresses looked up for a spot, so each spot is asked of the geocoder once. The key is
 * the position rounded to four decimals (about 11 m); an empty address means "asked, none found".
 */
export const place = pgTable(
  'place',
  {
    orgId: orgId(),
    key: text('key').notNull(),
    address: text('address').notNull(),
    at: stamp('at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

export type Place = Row<typeof place>;
