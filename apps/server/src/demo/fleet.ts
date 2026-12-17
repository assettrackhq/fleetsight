// The fleet a demo stand shows: units, where they are based, and which of them has something wrong
// with its camera. Everything here is drawn from one seeded generator, so the same `--seed` builds
// the same stand twice — a screenshot in a deck and the stand it was taken from stay the same.

import { eq } from 'drizzle-orm';
import { columns, db } from '../db/client.js';
import { unitGroup, unitGroupMember, vehicle } from '../db/schema.js';
import { learnSensors } from '../domain/fleet/index.js';
import { newId } from '../infra/id.js';
import { DEPOTS, type Depot } from './depots.js';
import { roadOf } from './road.js';

/**
 * A small deterministic generator. Not crypto and not meant to be: a demo stand that redraws itself
 * on every seed is impossible to talk about over a call.
 */
export function rng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/// What the stand's units are. A mixed fleet, because the screens that group by model or by group
/// are empty on a fleet of one kind of van.
const MODELS = ['Mercedes Sprinter', 'Ford Transit', 'Renault Master', 'MAN TGE', 'Iveco Daily'];

const GROUPS = ['Dostawy miejskie', 'Trasy długie', 'Serwis'];

/// What is wrong with a camera, and how often. Most are fine: a stand where half the fleet is broken
/// reads as a bug rather than as a fleet.
export type Fault = 'none' | 'sd_failing' | 'obstructed' | 'offline' | 'channel_lost';

const FAULTS: Fault[] = [
  'none',
  'none',
  'none',
  'none',
  'none',
  'none',
  'sd_failing',
  'obstructed',
  'offline',
  'channel_lost',
];

export interface Unit {
  id: string;
  ident: string;
  name: string;
  depot: Depot;
  fault: Fault;
  channels: number;
  /// Where the odometer stood when the stand's first day began; every day adds to it.
  odometerKm: number;
}

const plate = (city: string, n: number): string => {
  const head = { Warszawa: 'WX', Kraków: 'KR', Gdańsk: 'GD', Wrocław: 'DW', Poznań: 'PO' }[city];
  return `${head ?? 'WX'} ${String(10000 + n * 137).slice(0, 5)}`;
};

/**
 * The roster, written to the database. Idempotent on ident: running the generator again over a
 * stand that already has these units adds nothing and keeps their ids, so the links in somebody's
 * open tab still resolve.
 */
export async function makeFleet(count: number, random: () => number): Promise<Unit[]> {
  const groups: string[] = [];
  for (const name of GROUPS) {
    const found = (
      await db.select(columns(unitGroup)).from(unitGroup).where(eq(unitGroup.name, name))
    )[0];
    const id = found?.id ?? newId();
    if (!found) await db.insert(unitGroup).values({ id, name });
    groups.push(id);
  }

  const units: Unit[] = [];
  for (let n = 0; n < count; n += 1) {
    const depot = DEPOTS[n % DEPOTS.length]!;
    const ident = `demo-${String(n + 1).padStart(3, '0')}`;
    const name = `${depot.city} ${String(n + 1).padStart(2, '0')}`;
    const fault = n === 0 ? 'none' : FAULTS[Math.floor(random() * FAULTS.length)]!;
    const channels = random() < 0.4 ? 4 : 2;

    const existing = (
      await db.select(columns(vehicle)).from(vehicle).where(eq(vehicle.ident, ident))
    )[0];
    const id = existing?.id ?? newId();
    // A stand filled before units were added as JT/T 808 sends no session.opened to learn it from.
    if (existing && existing.protocol === null && existing.expectedProtocol === null)
      await db.transaction(async (tx) => {
        await learnSensors(tx, id, 'jt808', true);
        await tx
          .update(vehicle)
          .set({ protocol: 'jt808', expectedProtocol: 'jt808' })
          .where(eq(vehicle.id, id));
      });
    if (!existing) {
      await db.insert(vehicle).values({
        id,
        ident,
        name,
        plate: plate(depot.city, n + 1),
        vin: `DEMO${String(n + 1).padStart(13, '0')}`,
        model: MODELS[n % MODELS.length]!,
        cameraChannels: channels,
        protocol: 'jt808',
        expectedProtocol: 'jt808',
        lat: roadOf(depot.city).at(0).lat,
        lon: roadOf(depot.city).at(0).lon,
      });
      await db
        .insert(unitGroupMember)
        .values({ groupId: groups[n % groups.length]!, unitId: id })
        .onConflictDoNothing();
    }

    units.push({
      id,
      ident,
      name,
      depot,
      fault,
      channels,
      odometerKm: 40_000 + Math.floor(random() * 160_000),
    });
  }
  return units;
}
