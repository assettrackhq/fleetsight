// A unit's own row: finding, registering, changing and removing it, and the SIM usage and
// unclaimed cameras read beside it. The list with live status is in units.ts.
import './trash.js';
import {
  type CameraFacts,
  type DeviceProtocol,
  sensedCamera,
  type TripPatch,
  UNIT_COLORS,
  UNIT_ICONS,
  type UnitColor,
  type UnitIcon,
} from '@routly/contract';
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import {
  forgetSpans,
  identLane,
  requestReplay,
  serially,
  tripSettingsOf,
  unitLane,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { columns, db, rowsOf, violatedUnique } from '../../db/client.js';
import { epochMs } from '../../db/epoch.js';
import {
  dataUsage,
  event,
  media,
  sdRequest,
  telemetry,
  tripComment,
  tripNote,
  type Vehicle,
  vehicle,
} from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { failed } from '../../infra/log.js';
import { lockKey } from '../core/index.js';
import { putInTrash } from '../trash/index.js';
import type { Channel } from './channels.js';
import { learnSensors } from './protocol.js';
import { rekeyed } from './rekey.js';
import { type Knock, unclaimedKnocks } from './unclaimed.js';

export type NewUnit = {
  name: string;
  ident: string;
  plate: string;
  model: string;
  /// The column default when the caller has no count; null for a unit with no camera.
  cameraChannels?: number | null;
  expectedProtocol?: DeviceProtocol;
};

export type UnitPatch = {
  name?: string;
  plate?: string;
  vin?: string;
  icon?: UnitIcon;
  color?: UnitColor;
  channels?: Channel[];
  trip?: TripPatch;
  /// Typed, not yet read against a protocol: changeUnit reads it against the unit's.
  ident?: string;
  expectedProtocol?: DeviceProtocol;
  model?: string;
  cameraChannels?: number | null;
};

export { UNIT_COLORS, UNIT_ICONS };
export const isUnitIcon = (v: unknown): v is UnitIcon => UNIT_ICONS.includes(v as UnitIcon);
export const isUnitColor = (v: unknown): v is UnitColor => UNIT_COLORS.includes(v as UnitColor);

/// A stored unit as the contract answers it: the fix columns under `position`, by the standard names.
/// Its sensor template is the sensors config's to answer, its trip settings the unit list's.
/// Its card and lens are the Storage and Lens covered sensors' where it has them.
export function vehicleAnswer<
  V extends Pick<
    Vehicle,
    'lat' | 'lon' | 'speedKmh' | 'headingDeg' | 'sensorSd' | 'sensorSdSince' | 'sensorCovered'
  > &
    CameraFacts &
    Partial<Pick<Vehicle, 'sensorTemplateId' | 'sensorDetached' | 'trip' | 'mileageKm'>>,
>({
  lat,
  lon,
  speedKmh,
  headingDeg,
  sensorTemplateId: _,
  sensorDetached: __,
  trip: ___,
  mileageKm,
  sensorSd,
  sensorSdSince,
  sensorCovered,
  ...rest
}: V) {
  const { covered: ____, ...camera } = sensedCamera({
    ...rest,
    sensorSd,
    sensorSdSince,
    sensorCovered,
  });
  return {
    ...rest,
    ...camera,
    /// The Mileage sensor's reading, ahead of the odometer the unit stored.
    ...(mileageKm == null ? {} : { odometerKm: mileageKm }),
    position: { latitude: lat, longitude: lon, speed: speedKmh, direction: headingDeg },
  };
}

export async function findUnit(id: string): Promise<Vehicle | undefined> {
  return (await db.select(columns(vehicle)).from(vehicle).where(eq(vehicle.id, id)))[0];
}

/// What a request to a camera needs of its unit: the ident to address it by and the channel switches.
export async function findCamera(id: string) {
  return (
    await db
      .select({
        name: vehicle.name,
        ident: vehicle.ident,
        cameraChannels: vehicle.cameraChannels,
        channels: vehicle.channels,
      })
      .from(vehicle)
      .where(eq(vehicle.id, id))
  )[0];
}

/// The SIM's bytes per UTC day for the last `usageDays` days, oldest first, days with nothing sent as zero.
export async function usageByDay(ident: string): Promise<{ day: string; bytes: number }[]> {
  const many = limits.units.usageDays;
  const days = Array.from({ length: many }, (_, i) =>
    new Date(Date.now() - (many - 1 - i) * DAY_MS).toISOString().slice(0, 10),
  );
  const rows = await db
    .select({ day: dataUsage.day, bytes: dataUsage.bytes })
    .from(dataUsage)
    .where(and(eq(dataUsage.ident, ident), gte(dataUsage.day, days[0] ?? '')));
  const byDay = new Map(rows.map((r) => [r.day, r.bytes]));
  return days.map((day) => ({ day, bytes: byDay.get(day) ?? 0 }));
}

/// The new unit, or null when another unit already has the ident. What the camera sent before
/// anyone claimed it is stored under its ident, so those events and clips are handed to the unit.
/// The claim holds the ident's lane, which an ingest of that unknown ident also holds, so a unit is
/// never created between a batch reading its owners and that batch feeding the engine.
export async function addUnit(input: NewUnit): Promise<Vehicle | null> {
  return serially(identLane(input.ident), () =>
    db.transaction(async (tx) => {
      // Two requests for one ident would both pass the check before either inserts.
      await lockKey(`unit-ident:${input.ident}`);
      const taken = await tx
        .select({ id: vehicle.id })
        .from(vehicle)
        .where(eq(vehicle.ident, input.ident));
      return taken[0] ? null : await claimIdent(tx, input);
    }),
  );
}

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/// The unit's row and the hand-over, inside the caller's transaction; null when a unit already has
/// the ident. The ident is unique across organisations, so the check the caller ran under row-level
/// security cannot see a unit of another organisation and only the insert can refuse it.
export async function claimIdent(tx: Tx, input: NewUnit): Promise<Vehicle | null> {
  const row = (
    await tx
      .insert(vehicle)
      .values({
        id: newId(),
        name: input.name,
        ident: input.ident,
        plate: input.plate,
        model: input.model,
        cameraChannels: input.cameraChannels,
        expectedProtocol: input.expectedProtocol,
      })
      .onConflictDoNothing()
      .returning(columns(vehicle))
  )[0];
  if (!row) return null;
  await tx
    .update(event)
    .set({ vehicleId: row.id })
    .where(and(eq(event.ident, input.ident), isNull(event.vehicleId)));
  await tx
    .update(media)
    .set({ vehicleId: row.id })
    .where(and(eq(media.ident, input.ident), isNull(media.vehicleId)));
  return row;
}

/**
 * The unit goes. Its events and clips stay, unclaimed, and its positions stay by ident — but the
 * rows that name the unit as their owner go with it, because the schema cascades them: the notes
 * and comments somebody wrote on its trips, and the card pulls asked of it. Counted before the
 * delete so the audit row can say how much went, which is the only record left of them.
 */
export async function removeUnit(
  id: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<(Vehicle & { cascade: Cascade }) | undefined> {
  const removed = await db.transaction(async (tx) => {
    const row = (await tx.select(columns(vehicle)).from(vehicle).where(eq(vehicle.id, id)))[0];
    if (!row) return undefined;
    const cascade: Cascade = {
      notes: (
        await tx.select({ begin: tripNote.begin }).from(tripNote).where(eq(tripNote.vehicleId, id))
      ).length,
      comments: (
        await tx
          .select({ id: tripComment.id })
          .from(tripComment)
          .where(eq(tripComment.vehicleId, id))
      ).length,
      pulls: (
        await tx.select({ id: sdRequest.id }).from(sdRequest).where(eq(sdRequest.vehicleId, id))
      ).length,
    };
    await putInTrash('vehicle', id, by);
    return { ...row, cascade };
  });
  if (removed) forgetSpans(id);
  return removed;
}

/** What went with the unit, for the audit row. */
export interface Cascade {
  notes: number;
  comments: number;
  pulls: number;
}

/**
 * The unit changed. A trip setting set to null goes back to the install default; one that changes
 * what the unit detects trips with, or a protocol that gives the unit its default sensors, has every
 * stored message of the unit recomputed, after the change is committed, so the recompute reads the
 * new settings.
 */
export async function changeUnit(
  id: string,
  { trip, ...asked }: UnitPatch,
): Promise<Vehicle | undefined | 'taken' | { error: string }> {
  let retrip = false;
  const updated = await db
    .transaction(async (tx) => {
      let patch = asked;
      if (asked.ident !== undefined || asked.expectedProtocol !== undefined) {
        const keyed = await rekeyed(tx, id, asked);
        if (keyed === undefined || keyed === 'taken' || 'error' in keyed) return keyed;
        patch = keyed.set;
      }
      const before = trip
        ? (
            await tx
              .select({ trip: vehicle.trip })
              .from(vehicle)
              .where(eq(vehicle.id, id))
              .for('update')
          )[0]
        : undefined;
      if (trip && !before) return undefined;
      const set = before && trip ? { ...patch, trip: mergedTrip(before.trip, trip) } : patch;
      const row = (
        await tx.update(vehicle).set(set).where(eq(vehicle.id, id)).returning(columns(vehicle))
      )[0];
      retrip =
        before !== undefined &&
        row !== undefined &&
        JSON.stringify(tripSettingsOf(before)) !== JSON.stringify(tripSettingsOf(row));
      /// The device's own word on its protocol wins over the one typed.
      if (row && asked.expectedProtocol !== undefined) {
        const learned = await learnSensors(tx, id, row.protocol ?? row.expectedProtocol);
        retrip ||= learned;
      }
      return row;
    })
    .catch((err: unknown) => {
      // Another organisation's unit holds the new ID: only the unique index could see it.
      if (violatedUnique(err) === 'vehicle_ident_unique') return 'taken' as const;
      throw err;
    });
  if (typeof updated !== 'object' || updated === null || 'error' in updated) return updated;
  /// Asked for in the engine's queue, which cannot be waited on inside the transaction: a recompute
  /// under way rewrites the row from what it read. A failure here leaves the change saved, so it is
  /// logged rather than answered as a failed write.
  if (retrip)
    await serially(unitLane(id), () => requestReplay(id, new Date(0))).catch((err: unknown) =>
      failed('recompute of a unit not asked for', err, { vehicleId: id }),
    );
  return updated;
}

function mergedTrip(own: Vehicle['trip'], patch: TripPatch): Vehicle['trip'] {
  const merged: Record<string, unknown> = { ...own, ...patch };
  for (const [key, value] of Object.entries(patch)) if (value === null) delete merged[key];
  return merged as Vehicle['trip'];
}

/// Idents that sent positions but belong to no unit. A bad fix counts here, unlike everywhere
/// else: a camera reporting nothing but noise is still a camera knocking. Times are epoch ms.
export async function knockingIdents(): Promise<Knock[]> {
  const kept = await storedKnocks();
  const known = new Set(kept.map((k) => k.ident));
  const dropped = unclaimedKnocks().filter((k) => !known.has(k.ident));
  if (dropped.length === 0) return kept;
  const claimed = new Set(
    (
      await db
        .select({ ident: vehicle.ident })
        .from(vehicle)
        .where(
          inArray(
            vehicle.ident,
            dropped.map((k) => k.ident),
          ),
        )
    ).map((r) => r.ident),
  );
  return [...kept, ...dropped.filter((k) => !claimed.has(k.ident))];
}

async function storedKnocks(): Promise<Knock[]> {
  /// Each step asks the (ident, at) primary key for the next ident after the last, so the walk
  /// costs one lookup per camera and not one read of every message kept; first and last seen are
  /// two more lookups on the same key.
  return rowsOf<Knock>(sql`
    with recursive seen(ident) as (
      select min(${telemetry.ident}) from ${telemetry}
      union all
      select (select min(${telemetry.ident}) from ${telemetry} where ${telemetry.ident} > seen.ident)
      from seen where seen.ident is not null
    )
    select seen.ident as ident,
      (select ${epochMs(sql`min(${telemetry.at})`)} from ${telemetry} where ${telemetry.ident} = seen.ident)::float8 as "firstSeenAt",
      (select ${epochMs(sql`max(${telemetry.at})`)} from ${telemetry} where ${telemetry.ident} = seen.ident)::float8 as "lastSeenAt"
    from seen
    where seen.ident is not null and seen.ident not in (select ${vehicle.ident} from ${vehicle})
  `);
}
