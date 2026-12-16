import {
  TACHO_CARD_TYPES,
  TACHO_COMPLETENESS,
  TACHO_FILE_KINDS,
  TACHO_GENERATIONS,
  TACHO_SIGNATURE,
  TACHO_SOURCES,
  TACHO_SUBJECTS,
} from '@fleetsight-core/contract';
import {
  bigint,
  date,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { driver } from './drivers.js';
import { vehicle } from './fleet.js';
import { orgId, type Row, stamp } from './shared.js';

/// One original tachograph file. The bytes are the record: activity days and infringements are read
/// from them when asked, so a parser upgrade needs no migration. What is kept here is what a list,
/// the matching and the due dates need without opening a file. A vehicle or a driver that is
/// deleted leaves the file, unmatched, because the law asks for the file and not for the row.
export const tachoFile = pgTable(
  'tacho_file',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    kind: text('kind', { enum: TACHO_FILE_KINDS }).notNull(),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    fileName: text('file_name'),
    source: text('source', { enum: TACHO_SOURCES }).notNull(),
    receivedAt: stamp('received_at').notNull().defaultNow(),
    downloadedAt: stamp('downloaded_at'),
    firstDay: date('first_day'),
    lastDay: date('last_day'),
    completeness: text('completeness', { enum: TACHO_COMPLETENESS }).notNull(),
    generation: text('generation', { enum: TACHO_GENERATIONS }),
    cardType: text('card_type', { enum: TACHO_CARD_TYPES }),
    signature: text('signature', { enum: TACHO_SIGNATURE }).notNull(),
    verifier: text('verifier').notNull(),
    warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
    vin: text('vin'),
    plate: text('plate'),
    plateNation: text('plate_nation'),
    cardNumber: text('card_number'),
    cardNation: text('card_nation'),
    /// A card file's expiry, as the card states it.
    cardExpiresOn: date('card_expires_on'),
    /// The company card a VU file names as its last downloader, `<nation>:<number>`: the cards this
    /// fleet downloads with, which tell its own company locks from another company's.
    downloadedBy: text('downloaded_by'),
    vehicleId: text('vehicle_id').references(() => vehicle.id, { onDelete: 'set null' }),
    driverId: text('driver_id').references(() => driver.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('tacho_file_sha256').on(t.orgId, t.sha256),
    index('tacho_file_received').on(t.orgId, t.receivedAt),
    index('tacho_file_vehicle').on(t.vehicleId, t.lastDay),
    index('tacho_file_driver').on(t.driverId, t.lastDay),
  ],
);

export type TachoFileRow = Row<typeof tachoFile>;

/// A vehicle unit under tracking, and the day its count starts while it has no download.
export const tachoUnit = pgTable(
  'tacho_unit',
  {
    orgId: orgId(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehicle.id, { onDelete: 'cascade' }),
    trackedFrom: date('tracked_from').notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.vehicleId] })],
);

/// A company lock a VU file records. Kept apart from the file, because each download repeats the
/// locks of the ones before it and the due list reads them without opening a file.
export const tachoLock = pgTable(
  'tacho_lock',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehicle.id, { onDelete: 'cascade' }),
    lockIn: stamp('lock_in'),
    lockOut: stamp('lock_out'),
    companyName: text('company_name').notNull(),
    companyCard: text('company_card'),
  },
  (t) => [
    unique('tacho_lock_once').on(t.orgId, t.vehicleId, t.lockIn, t.companyCard).nullsNotDistinct(),
  ],
);

/// One reminder letter per subject and due date: a due date that moves is a new reminder.
export const tachoReminder = pgTable(
  'tacho_reminder',
  {
    orgId: orgId(),
    subject: text('subject', { enum: TACHO_SUBJECTS }).notNull(),
    subjectId: text('subject_id').notNull(),
    dueOn: date('due_on').notNull(),
    sentAt: stamp('sent_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.subject, t.subjectId, t.dueOn] })],
);

export const TACHO_SYNC_KINDS = ['driver', 'vehicle'] as const;

/// The organisation's link to one TachoSync company. The API key is sealed with FS_SECRET_KEY
/// (infra/sealed.ts) and is never read back out to a person.
export const tachoSync = pgTable('tacho_sync', {
  orgId: orgId().primaryKey(),
  companyId: text('company_id').notNull(),
  companyName: text('company_name').notNull(),
  apiKey: text('api_key').notNull(),
  /// Every remote download before this moment is imported. Moves only after a sweep with no
  /// failure, so a file that failed is asked for again.
  checkpoint: stamp('checkpoint'),
  lastRunAt: stamp('last_run_at'),
  lastError: text('last_error'),
  linkedAt: stamp('linked_at').notNull().defaultNow(),
});

/// Each remote download imported, by TachoSync's own id: the overlapping windows ask for a file
/// again, and this is what skips it without downloading it twice.
export const tachoSyncSeen = pgTable(
  'tacho_sync_seen',
  {
    orgId: orgId(),
    kind: text('kind', { enum: TACHO_SYNC_KINDS }).notNull(),
    remoteId: text('remote_id').notNull(),
    fileId: text('file_id').references(() => tachoFile.id, { onDelete: 'set null' }),
    seenAt: stamp('seen_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.kind, t.remoteId] })],
);
