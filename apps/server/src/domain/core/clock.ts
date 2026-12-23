// A camera's clock is set to where it was installed, and every time it sends is that wall clock
// with no zone on it. Each camera's offset is learned from its own live reports, so this install
// stores and shows UTC and asks a camera for footage in the camera's own time.

import type { IngestBatch } from '@routly/contract';
import { and, eq, inArray } from 'drizzle-orm';
import { HOUR_MS, MINUTE_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { calcState, sdRequest, vehicle } from '../../db/schema.js';
import { namedOf } from './named.js';

/// Zones are whole quarter hours, and a live report arrives seconds after it was taken.
const STEP = 15 * MINUTE_MS;
/// No zone is further from UTC than this; a wider gap is a clock that was never set.
const WIDEST = 14 * HOUR_MS;
const NAME = 'clock';

type Clock = { offsetMs: number };

async function vehiclesOf(
  idents: string[],
): Promise<{ ids: Map<string, string>; n9m: Set<string> }> {
  const ids = new Map<string, string>();
  const n9m = new Set<string>();
  if (idents.length === 0) return { ids, n9m };
  for (const row of await db
    .select({
      id: vehicle.id,
      ident: vehicle.ident,
      protocol: vehicle.protocol,
      expected: vehicle.expectedProtocol,
    })
    .from(vehicle)
    .where(inArray(vehicle.ident, idents))) {
    ids.set(row.ident, row.id);
    if ((row.protocol ?? row.expected) === 'n9m') n9m.add(row.ident);
  }
  return { ids, n9m };
}

async function stored(vehicleIds: string[]): Promise<Map<string, number>> {
  if (vehicleIds.length === 0) return new Map();
  return new Map(
    (
      await db
        .select({ key: calcState.deviceKey, state: calcState.state })
        .from(calcState)
        .where(and(inArray(calcState.deviceKey, vehicleIds), eq(calcState.name, NAME)))
    ).map((row) => [row.key, (row.state as Clock).offsetMs]),
  );
}

/** How far a camera's clock runs ahead of UTC, from one report taken just before it arrived. */
export function offsetFrom(occurredAt: string, receivedAt: string): number | null {
  const gap = Date.parse(occurredAt) - Date.parse(receivedAt);
  if (!Number.isFinite(gap) || Math.abs(gap) > WIDEST) return null;
  return Math.round(gap / STEP) * STEP || 0;
}

/**
 * The batch with every camera-clock time turned to UTC. A live, valid report updates the camera's
 * offset first, so a clock moved for summer time is followed by its next report. An N9M recorder's
 * gateway sends UTC already and owns the recorder zone, so no stored or learned offset touches
 * its positions, events or media. A live clip the gateway stamped itself is UTC already; a pulled
 * one starts where its request does, which this install holds in UTC (the gateway echoes the
 * window it was sent, in the camera's time).
 */
export async function toUtc(batch: IngestBatch): Promise<IngestBatch> {
  const idents = new Set<string>();
  for (const p of batch.positions ?? []) idents.add(p.ident);
  for (const e of batch.events ?? []) idents.add(e.ident);
  for (const m of batch.media ?? []) idents.add(m.ident);
  const { ids, n9m } = await vehiclesOf([...idents]);
  const offsets = await stored([...ids.values()]);

  /// A camera whose clock moved teaches its new offset with its newest live fix. What the batch
  /// holds from before that fix was taken under the old offset, and a catch-up spanning a change of
  /// summer time would otherwise shift by the hour. With no offset stored yet, the new one is the
  /// only evidence there is and serves every row.
  const learned = new Map<string, { at: number; before: number }>();
  const live = (batch.positions ?? [])
    .filter((p) => namedOf(p).valid && p.kind === 'live' && !n9m.has(p.ident))
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  for (const p of live) {
    const id = ids.get(p.ident);
    if (!id) continue;
    const offsetMs = offsetFrom(p.timestamp, p.receivedAt);
    const known = offsets.get(id);
    if (offsetMs === null || known === offsetMs) continue;
    if (known !== undefined) learned.set(id, { at: Date.parse(p.timestamp), before: known });
    offsets.set(id, offsetMs);
    await db
      .insert(calcState)
      .values({ deviceKey: id, name: NAME, state: { offsetMs } satisfies Clock })
      .onConflictDoUpdate({
        target: [calcState.deviceKey, calcState.name],
        set: { state: { offsetMs } satisfies Clock, updatedAt: new Date() },
      });
  }

  /// N9M recorders decide their own UTC in the gateway, using the zone they declare or a live
  /// reading. Neither a stored offset nor a new live fix teaches or shifts an N9M row here.
  const utc = (ident: string, at: string) => {
    if (n9m.has(ident)) return at;
    const id = ids.get(ident) ?? '';
    const taught = learned.get(id);
    const offsetMs = (taught && Date.parse(at) < taught.at ? taught.before : offsets.get(id)) ?? 0;
    return offsetMs ? new Date(Date.parse(at) - offsetMs).toISOString() : at;
  };
  const asked = new Map(
    (
      await db
        .select({ id: sdRequest.id, from: sdRequest.from })
        .from(sdRequest)
        .where(
          inArray(
            sdRequest.id,
            (batch.media ?? []).flatMap((m) => (m.requestId ? [m.requestId] : [])),
          ),
        )
    ).map((row) => [row.id, row.from.toISOString()]),
  );
  return {
    ...batch,
    positions: batch.positions?.map((p) => ({ ...p, timestamp: utc(p.ident, p.timestamp) })),
    events: batch.events?.map((e) => ({ ...e, occurredAt: utc(e.ident, e.occurredAt) })),
    media: batch.media?.map((m) => {
      if (m.requestId) return { ...m, startedAt: asked.get(m.requestId) ?? m.startedAt };
      if (m.kind !== 'live_record') return { ...m, startedAt: utc(m.ident, m.startedAt) };
      return m.filmedAt ? { ...m, filmedAt: utc(m.ident, m.filmedAt) } : m;
    }),
  };
}

/** How far this vehicle's camera clock runs ahead of UTC; 0 until it has reported live. */
export async function offsetOf(vehicleId: string): Promise<number> {
  const [row] = await db
    .select({ protocol: vehicle.protocol, expected: vehicle.expectedProtocol })
    .from(vehicle)
    .where(eq(vehicle.id, vehicleId));
  /// The gateway converts N9M card times itself with the recorder's own zone, so its card
  /// already speaks UTC; adding this install's learned offset would shift it a second time.
  if ((row?.protocol ?? row?.expected) === 'n9m') return 0;
  return (await stored([vehicleId])).get(vehicleId) ?? 0;
}

/** A UTC instant as the camera's own clock reads it, still written as an ISO string. */
export const onCamera = async (vehicleId: string, at: Date): Promise<string> =>
  new Date(at.getTime() + (await offsetOf(vehicleId))).toISOString();

/** Reads times the camera's clock gave back as UTC, its offset looked up once for all of them. */
export async function fromCamera(vehicleId: string): Promise<(at: string) => string> {
  const offset = await offsetOf(vehicleId);
  return (at) => new Date(Date.parse(at) - offset).toISOString();
}
