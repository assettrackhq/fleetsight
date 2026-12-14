// A unit's own row: finding, registering, changing and removing it, and the SIM usage and
// unclaimed cameras read beside it. The list with live status is in units.ts.
import { UNIT_COLORS, UNIT_ICONS, type UnitColor, type UnitIcon } from '@fleetsight-core/contract';
import { and, eq, gte, isNull, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { columns, db, rowsOf } from '../../db/client.js';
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
import { lockKey } from '../core/index.js';
import type { Channel } from './channels.js';

export type NewUnit = {
  name: string;
  ident: string;
  plate: string;
  model: string;
  /// The column default when the caller has no count.
  cameraChannels?: number;
};

export type UnitPatch = {
  name?: string;
  plate?: string;
  vin?: string;
  icon?: UnitIcon;
  color?: UnitColor;
  channels?: Channel[];
};

export { UNIT_COLORS, UNIT_ICONS };
export const isUnitIcon = (v: unknown): v is UnitIcon => UNIT_ICONS.includes(v as UnitIcon);
export const isUnitColor = (v: unknown): v is UnitColor => UNIT_COLORS.includes(v as UnitColor);

/// A stored unit as the contract answers it: the fix columns under `position`, by the standard names.
/// Its sensor template is the sensors config's to answer.
export function vehicleAnswer<
  V extends Pick<Vehicle, 'lat' | 'lon' | 'speedKmh' | 'headingDeg'> &
    Partial<Pick<Vehicle, 'sensorTemplateId' | 'sensorDetached'>>,
>({ lat, lon, speedKmh, headingDeg, sensorTemplateId: _, sensorDetached: __, ...rest }: V) {
  return {
    ...rest,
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
export async function addUnit(input: NewUnit): Promise<Vehicle | null> {
  return db.transaction(async (tx) => {
    // Two requests for one ident would both pass the check before either inserts.
    await lockKey(`unit-ident:${input.ident}`);
    const taken = await tx
      .select({ id: vehicle.id })
      .from(vehicle)
      .where(eq(vehicle.ident, input.ident));
    return taken[0] ? null : await claimIdent(tx, input);
  });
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
): Promise<(Vehicle & { cascade: Cascade }) | undefined> {
  return db.transaction(async (tx) => {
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
    const gone = (
      await tx.delete(vehicle).where(eq(vehicle.id, id)).returning(columns(vehicle))
    )[0];
    return gone ? { ...gone, cascade } : undefined;
  });
}

/** What went with the unit, for the audit row. */
export interface Cascade {
  notes: number;
  comments: number;
  pulls: number;
}

export async function changeUnit(id: string, patch: UnitPatch): Promise<Vehicle | undefined> {
  return (
    await db.update(vehicle).set(patch).where(eq(vehicle.id, id)).returning(columns(vehicle))
  )[0]!;
}

/// Idents that sent positions but belong to no unit. A bad fix counts here, unlike everywhere
/// else: a camera reporting nothing but noise is still a camera knocking. Times are epoch ms.
export async function knockingIdents(): Promise<
  { ident: string; firstSeenAt: number; lastSeenAt: number }[]
> {
  /// Each step asks the (ident, at) primary key for the next ident after the last, so the walk
  /// costs one lookup per camera and not one read of every message kept; first and last seen are
  /// two more lookups on the same key.
  return rowsOf<{ ident: string; firstSeenAt: number; lastSeenAt: number }>(sql`
    with recursive seen(ident) as (
      select min(${telemetry.ident}) from ${telemetry}
      union all
      select (select min(${telemetry.ident}) from ${telemetry} where ${telemetry.ident} > seen.ident)
      from seen where seen.ident is not null
    )
    select seen.ident as ident,
      (select extract(epoch from min(${telemetry.at})) * 1000 from ${telemetry} where ${telemetry.ident} = seen.ident)::float8 as "firstSeenAt",
      (select extract(epoch from max(${telemetry.at})) * 1000 from ${telemetry} where ${telemetry.ident} = seen.ident)::float8 as "lastSeenAt"
    from seen
    where seen.ident is not null and seen.ident not in (select ${vehicle.ident} from ${vehicle})
  `);
}
