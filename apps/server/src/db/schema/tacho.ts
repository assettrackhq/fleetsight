import {
  TACHO_CARD_TYPES,
  TACHO_COMPLETENESS,
  TACHO_FILE_KINDS,
  TACHO_GENERATIONS,
  TACHO_SIGNATURE,
  TACHO_SOURCES,
} from '@fleetsight-core/contract';
import { bigint, date, index, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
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
