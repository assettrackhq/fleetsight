// Heard episodes the last gap sweep closed: which of them a unit's new messages may continue.

import { and, eq } from 'drizzle-orm';
import type { NormalizedMessage } from 'fleet-telematics-engine';
import { DAY_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { calcState } from '../../db/schema.js';
import { alertSlug } from './alerts.js';
import { alertHears, type HeardRow, silenceOf } from './heard.js';
import { closedAlertEnds } from './heardReads.js';
import type { VehicleMessages } from './message.js';
import { gapMs, TRIP_DEFAULTS, type TripSettings } from './tripSettings.js';

async function sweepState(): Promise<{ at?: string; since?: string } | undefined> {
  const [row] = await db
    .select({ state: calcState.state })
    .from(calcState)
    .where(and(eq(calcState.deviceKey, `sweep:${currentOrg()}`), eq(calcState.name, 'sweep')));
  return row?.state as { at?: string; since?: string } | undefined;
}

/// When the last gap sweep ran, or undefined before one has: the row `runSweeps` keeps.
export async function lastSweepAt(): Promise<Date | undefined> {
  const at = (await sweepState())?.at;
  return at ? new Date(at) : undefined;
}

/// The first successful sweep of the current uninterrupted run, or `fallback` when none has run yet.
/// A legacy row without `since` keeps the old cadence assumption.
export async function sweepRunStart(fallback: Date): Promise<Date> {
  const state = await sweepState();
  if (!state?.at) return fallback;
  if (!state.since) return new Date(0);
  const since = new Date(state.since);
  return Number.isNaN(since.getTime()) ? fallback : since;
}

/// Each unit's newest closed alert interval ends, for the units of a batch whose first input
/// message is before the last sweep: a later message cannot have been closed by it. One query
/// for the whole batch, reading only each unit's alert types and ends within the longest
/// threshold before its first input message. Heard alerts skip a batch whose messages all start
/// after the sweep; placed alerts still match through their gap-behind sweep clock.
export async function sweptAlertEnds(
  vehicleIds: string[],
  heardById: Map<string, VehicleMessages>,
  heardRowsById: Map<string, HeardRow[]>,
  trips: Map<string, TripSettings>,
  lastSweep: Date | undefined,
  gapBehind = false,
): Promise<Map<string, Map<string, Date>> | undefined> {
  if (!lastSweep) return undefined;
  const scopes = vehicleIds.flatMap((vehicleId) => {
    const first = heardById.get(vehicleId)?.messages[0]?.timestamp;
    const rows = heardRowsById.get(vehicleId) ?? [];
    const gap = gapMs(trips.get(vehicleId) ?? TRIP_DEFAULTS);
    if (!first || rows.length === 0 || (!gapBehind && first.getTime() >= lastSweep.getTime()))
      return [];
    return [
      {
        vehicleId,
        types: rows.map((row) => alertSlug(row.id)),
        since: new Date(first.getTime() - Math.max(DAY_MS, gap)),
      },
    ];
  });
  return scopes.length > 0 ? await closedAlertEnds(scopes) : undefined;
}

/// An alert's episode a sweep closed that the batch may continue, and until when that alert's
/// messages wait for the recompute.
export type SweptAsk = { from: Date; heldUntil?: Record<string, string> };

/// The earliest end of an alert's episode a sweep closed that the batch may continue: the first
/// message after it that the alert hears is within its threshold. Each swept alert's held-until
/// covers the messages it heard in that run plus its own silence. `closedAfter` is how long past an
/// episode's end `lastSweep` must stand to have closed it: the whole silence for a heard alert, and
/// only its `ignoreUnderS` for a placed one, whose sweep clock is already one gap behind.
export function sweptAsk(
  rows: HeardRow[] | undefined,
  ends: Map<string, Date> | undefined,
  messages: NormalizedMessage[],
  lastSweep: Date | undefined,
  now: Date,
  gap: number,
  closedAfter: (row: HeardRow) => number = (row) => silenceOf(row, gap),
): SweptAsk | undefined {
  if (!rows || !ends || !lastSweep || lastSweep.getTime() > now.getTime()) return undefined;
  let earliest: Date | undefined;
  const heldUntil: Record<string, string> = {};
  for (const row of rows) {
    const slug = alertSlug(row.id);
    const end = ends.get(slug);
    if (!end) continue;
    const threshold = silenceOf(row, gap);
    if (lastSweep.getTime() - end.getTime() <= closedAfter(row)) continue;
    const heard = messages
      .filter((one) => one.timestamp > end && alertHears(row, one))
      .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    const first = heard[0];
    if (!first || first.timestamp.getTime() - end.getTime() > threshold) continue;
    if (!earliest || end.getTime() < earliest.getTime()) earliest = end;
    let latest = first.timestamp;
    for (const one of heard.slice(1)) {
      if (one.timestamp.getTime() - latest.getTime() > threshold) break;
      latest = one.timestamp;
    }
    heldUntil[slug] = new Date(latest.getTime() + threshold).toISOString();
  }
  return earliest
    ? { from: earliest, ...(Object.keys(heldUntil).length > 0 ? { heldUntil } : {}) }
    : undefined;
}

/// Which of the held placed or heard alerts hear this batch and still must wait. Each caller has
/// its own set of rows, so the same alert never moves both replay threads.
export function heldFrom(
  heldUntil: Record<string, string> | undefined,
  rows: HeardRow[],
  messages: NormalizedMessage[],
  gap: number,
  nextHeld: Record<string, string> | undefined,
): Date | undefined {
  if (!heldUntil) return undefined;
  let from: Date | undefined;
  for (const [slug, until] of Object.entries(heldUntil)) {
    const row = rows.find((one) => alertSlug(one.id) === slug);
    if (!row) continue;
    const limit = Date.parse(until);
    let latest: Date | undefined;
    for (const message of messages) {
      const at = message.timestamp;
      if (at.getTime() > limit || !alertHears(row, message)) continue;
      if (!latest || at.getTime() > latest.getTime()) latest = at;
      if (!from || at.getTime() < from.getTime()) from = at;
    }
    if (!latest) continue;
    const extended = new Date(latest.getTime() + silenceOf(row, gap)).toISOString();
    if ((!nextHeld?.[slug] || extended > nextHeld[slug]) && nextHeld) nextHeld[slug] = extended;
  }
  return from;
}
