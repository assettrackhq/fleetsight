// The archive of originals. The bytes are written before the row, so a row always names a file
// that is there; a crash between the two leaves a file no row names, which the next upload of the
// same bytes overwrites with themselves.
import { createHash } from 'node:crypto';
import {
  TACHO_FILE_KINDS,
  type TachoAssignBody,
  type TachoFile,
  type TachoFileDetail,
  type TachoFileList,
} from '@routly/contract';
import { and, count, desc, eq, isNotNull, isNull, or, type SQL } from 'drizzle-orm';
import { columns, db, type Tx, violatedUnique } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { driver, type TachoFileRow, tachoFile, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { media } from '../../ports/index.js';
import { lockKey } from '../core/index.js';
import { addIdent } from '../drivers/index.js';
import { driverByCard, vehicleByVin } from './match.js';
import { readTacho, VERIFIER } from './read.js';
import { forgetUnit, recordUnit } from './units.js';

type Refusal = { error: string };
type Joined = TachoFileRow & { vehicleName: string | null; driverName: string | null };

const fileOut = (row: Joined): TachoFile => ({
  id: row.id,
  kind: row.kind,
  fileName: row.fileName,
  size: row.size,
  sha256: row.sha256,
  source: row.source,
  receivedAt: row.receivedAt.toISOString(),
  downloadedAt: row.downloadedAt?.toISOString() ?? null,
  firstDay: row.firstDay,
  lastDay: row.lastDay,
  completeness: row.completeness,
  generation: row.generation,
  cardType: row.cardType,
  signature: row.signature,
  identity: {
    vin: row.vin,
    plate: row.plate,
    plateNation: row.plateNation,
    cardNumber: row.cardNumber,
    cardNation: row.cardNation,
  },
  vehicle: row.vehicleId && row.vehicleName ? { id: row.vehicleId, name: row.vehicleName } : null,
  driver: row.driverId && row.driverName ? { id: row.driverId, name: row.driverName } : null,
});

const joined = () =>
  db
    .select({ ...columns(tachoFile), vehicleName: vehicle.name, driverName: driver.name })
    .from(tachoFile)
    .leftJoin(vehicle, eq(vehicle.id, tachoFile.vehicleId))
    .leftJoin(driver, eq(driver.id, tachoFile.driverId));

async function rowOf(id: string): Promise<Joined | undefined> {
  const [row] = await joined().where(eq(tachoFile.id, id));
  return row as Joined | undefined;
}

export type IntakeResult = { file: TachoFile; created: boolean } | { cancelled: true };

export type IntakeOptions = {
  /// Runs inside the archive transaction after its locks; false cancels every archive, unit,
  /// seen and media write of this call.
  guard?: (tx: Tx) => Promise<boolean>;
  /// Runs in the same transaction once the file row exists, whether it was stored now or before.
  record?: (tx: Tx, fileId: string) => Promise<void>;
};

const intakeKey = (sha256: string) => `tacho-intake:${currentOrg()}:${sha256}`;

async function knownFile(sha256: string): Promise<TachoFile | null> {
  const [known] = await db
    .select({ id: tachoFile.id })
    .from(tachoFile)
    .where(eq(tachoFile.sha256, sha256));
  return known ? fileOut((await rowOf(known.id)) as Joined) : null;
}

async function fileIdBySha(tx: Tx, sha256: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: tachoFile.id })
    .from(tachoFile)
    .where(eq(tachoFile.sha256, sha256));
  return row?.id ?? null;
}

/// Removes the media this call wrote when no archive row kept the same bytes, under the same
/// content lock every intake takes so a concurrent upload of those bytes is never left without its
/// original.
async function dropUnkeptMedia(storageKey: string, sha256: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockKey(intakeKey(sha256));
    if (!(await fileIdBySha(tx, sha256))) await media().remove(storageKey);
  });
}

/** The file as stored and whether this call stored it; the same bytes twice are one file. */
export async function intake(
  bytes: Uint8Array,
  meta: { fileName: string | null; source: TachoFile['source'] },
): Promise<{ file: TachoFile; created: boolean }>;
export async function intake(
  bytes: Uint8Array,
  meta: { fileName: string | null; source: TachoFile['source'] },
  options: IntakeOptions,
): Promise<IntakeResult>;
export async function intake(
  bytes: Uint8Array,
  meta: { fileName: string | null; source: TachoFile['source'] },
  options: IntakeOptions = {},
): Promise<IntakeResult> {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const known = await knownFile(sha256);
  if (known) {
    if (!options.guard && !options.record) return { file: known, created: false };
    return db.transaction(async (tx) => {
      await lockKey(intakeKey(sha256));
      if (options.guard && !(await options.guard(tx))) return { cancelled: true as const };
      if (options.record) await options.record(tx, known.id);
      return { file: known, created: false };
    });
  }
  const receivedAt = new Date();
  const reading = await readTacho(bytes, receivedAt);
  const storageKey = `tacho/${currentOrg()}/${sha256}`;
  const vehicleId = reading.kind === 'vu' ? await vehicleByVin(reading.identity.vin) : null;
  const driverId =
    reading.cardType === 'driver'
      ? await driverByCard(reading.identity.cardNation, reading.identity.cardNumber)
      : null;
  const id = newId();
  await media().write(storageKey, bytes);
  /// The row, what it records and the caller's marker land together under the link and organization
  /// locks the guard takes: a unit recorded apart from its file would be lost for good, since the
  /// same bytes again find the file and record nothing, and an invalidated import leaves none of
  /// them behind.
  type Stored = { id: string; created: boolean } | null;
  try {
    const stored = await db.transaction(async (tx): Promise<Stored> => {
      await lockKey(intakeKey(sha256));
      if (options.guard && !(await options.guard(tx))) {
        if (!(await fileIdBySha(tx, sha256))) await media().remove(storageKey);
        return null;
      }
      const other = await fileIdBySha(tx, sha256);
      if (other) {
        if (options.record) await options.record(tx, other);
        return { id: other, created: false };
      }
      /// Another writer may have removed the bytes while no row named them.
      if ((await media().size(storageKey)) !== bytes.byteLength)
        await media().write(storageKey, bytes);
      await tx.insert(tachoFile).values({
        id,
        kind: reading.kind,
        sha256,
        storageKey,
        size: bytes.byteLength,
        fileName: meta.fileName,
        source: meta.source,
        receivedAt,
        downloadedAt: reading.downloadedAt,
        firstDay: reading.firstDay,
        lastDay: reading.lastDay,
        completeness: reading.completeness,
        generation: reading.generation,
        cardType: reading.cardType,
        signature: reading.signature,
        verifier: VERIFIER,
        warnings: reading.warnings,
        ...reading.identity,
        cardExpiresOn: reading.cardExpiresOn,
        downloadedBy: reading.downloadedBy,
        vehicleId,
        driverId,
      });
      if (vehicleId) await recordUnit(vehicleId, reading, reading.firstDay, receivedAt);
      if (options.record) await options.record(tx, id);
      return { id, created: true };
    });
    if (!stored) return { cancelled: true as const };
    return { file: fileOut((await rowOf(stored.id)) as Joined), created: stored.created };
  } catch (error) {
    if (violatedUnique(error) === 'tacho_file_sha256') return intake(bytes, meta, options);
    await dropUnkeptMedia(storageKey, sha256).catch(() => undefined);
    throw error;
  }
}

/** A page of files, newest received first. */
export async function listFiles(query: {
  kind?: string;
  matched?: string;
  vehicleId?: string;
  driverId?: string;
  offset: number;
  limit: number;
}): Promise<Omit<TachoFileList, 'page' | 'pageSize'> | Refusal> {
  const where: SQL[] = [];
  if (query.kind) {
    if (!(TACHO_FILE_KINDS as readonly string[]).includes(query.kind))
      return { error: `kind is one of ${TACHO_FILE_KINDS.join(', ')}` };
    where.push(eq(tachoFile.kind, query.kind as TachoFile['kind']));
  }
  if (query.matched) {
    if (query.matched !== 'true' && query.matched !== 'false')
      return { error: 'matched is true or false' };
    const owned = or(isNotNull(tachoFile.vehicleId), isNotNull(tachoFile.driverId)) as SQL;
    where.push(
      query.matched === 'true'
        ? owned
        : (and(isNull(tachoFile.vehicleId), isNull(tachoFile.driverId)) as SQL),
    );
  }
  if (query.vehicleId) where.push(eq(tachoFile.vehicleId, query.vehicleId));
  if (query.driverId) where.push(eq(tachoFile.driverId, query.driverId));
  const filter = where.length > 0 ? and(...where) : undefined;
  const [rows, total] = await Promise.all([
    joined()
      .where(filter)
      .orderBy(desc(tachoFile.receivedAt), desc(tachoFile.id))
      .offset(query.offset)
      .limit(query.limit),
    db.select({ n: count() }).from(tachoFile).where(filter),
  ]);
  return { files: (rows as Joined[]).map(fileOut), total: total[0]?.n ?? 0 };
}

export async function getFile(id: string): Promise<TachoFileDetail | undefined> {
  const row = await rowOf(id);
  return row && { file: fileOut(row), warnings: row.warnings, verifier: row.verifier };
}

/** Where the original is kept, for the route that serves it. */
export async function originalOf(id: string) {
  const [row] = await db
    .select({
      storageKey: tachoFile.storageKey,
      sha256: tachoFile.sha256,
      fileName: tachoFile.fileName,
    })
    .from(tachoFile)
    .where(eq(tachoFile.id, id));
  return row;
}

/**
 * Says whose a file is. A VU file takes a vehicle and its sessions become assignments; a card file
 * of a driver card takes a driver, and the card becomes one of the driver's idents unless it is one
 * already, so the next file of the same card matches without anyone.
 */
export async function assignFile(
  id: string,
  body: TachoAssignBody,
): Promise<TachoFile | Refusal | undefined> {
  const row = await rowOf(id);
  if (!row) return undefined;
  if (row.kind === 'vu') {
    if (typeof body.vehicleId !== 'string' || body.driverId !== undefined)
      return { error: 'a VU file is given a vehicleId' };
    const [unit] = await db
      .select({ id: vehicle.id })
      .from(vehicle)
      .where(eq(vehicle.id, body.vehicleId));
    if (!unit) return { error: `no vehicle ${body.vehicleId}` };
    const bytes = await media().read(row.storageKey);
    const reading = bytes ? await readTacho(bytes, row.receivedAt) : null;
    await db.transaction(async () => {
      if (row.vehicleId && row.vehicleId !== unit.id) await forgetUnit(row.vehicleId, reading);
      await db.update(tachoFile).set({ vehicleId: unit.id }).where(eq(tachoFile.id, id));
      await recordUnit(unit.id, reading, row.firstDay, row.receivedAt);
    });
  } else {
    if (typeof body.driverId !== 'string' || body.vehicleId !== undefined)
      return { error: 'a card file is given a driverId' };
    if (row.cardType !== 'driver') return { error: 'only a driver card file has a driver' };
    const holder = await driverByCard(row.cardNation, row.cardNumber);
    if (holder && holder !== body.driverId)
      return { error: 'this card is an ident of another driver' };
    if (!holder && row.cardNumber && row.cardNation) {
      const added = await addIdent(body.driverId, {
        kind: 'tacho_card',
        value: row.cardNumber,
        issuingState: row.cardNation,
        expiresOn: row.cardExpiresOn,
      });
      if (!added) return { error: `no driver ${body.driverId}` };
      if ('error' in added) return added;
    } else {
      const [person] = await db
        .select({ erasedAt: driver.erasedAt })
        .from(driver)
        .where(eq(driver.id, body.driverId));
      if (!person) return { error: `no driver ${body.driverId}` };
      if (person.erasedAt) return { error: 'this driver was erased' };
    }
    await db.update(tachoFile).set({ driverId: body.driverId }).where(eq(tachoFile.id, id));
  }
  return fileOut((await rowOf(id)) as Joined);
}
