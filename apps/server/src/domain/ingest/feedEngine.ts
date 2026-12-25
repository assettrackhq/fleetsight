// The engine's turn after a batch's rows are stored: the live heard and placed threads, or the
// recompute a late or swept batch asks for.
import type { IngestPosition } from '@routly/contract';
import {
  decideFeed,
  feed,
  heardMessage,
  isHeard,
  lastSweepAt,
  type Pending,
  pendingReplays,
  requestReplay,
  spanKey,
  spans,
  sweptAlertEnds,
  TRIP_DEFAULTS,
  type TripSettings,
  toVehicleMessages,
  tripsOf,
  type VehicleMessages,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { failed } from '../../infra/log.js';
import { fireTransitions, type Moment } from '../alerts/index.js';
import type { SensorDefs } from '../sensors/index.js';
import type { RunSettings } from '../settings/index.js';
import { decisionInputs } from './decisionInputs.js';
import { engineInputs } from './engineInputs.js';
import type { Ingested } from './ingest.js';
import { keepReadings } from './keptReadings.js';
import { carriesHeld } from './sensorReadings.js';

/// Pays the recomputes a lost feed still owes, each thread from the first message of its own that
/// batch added.
export async function replayOwed(owed: Pick<Ingested['owed'], 'replays'>): Promise<void> {
  for (const { vehicleId, from, heardFrom } of owed.replays) {
    const heard = heardFrom ? new Date(heardFrom) : undefined;
    if (from) await requestReplay(vehicleId, new Date(from), undefined, false, { from: heard });
    else if (heard) await requestReplay(vehicleId, heard, undefined, true);
  }
}

/// A late alarm behind the live memory changes what it holds, so drop the memory for the next span.
function forgetLateHeld(
  allHeard: VehicleMessages[],
  positions: IngestPosition[],
  vehicleIdByIdent: Map<string, string>,
): string[] {
  const params = new Map<string, IngestPosition['params']>();
  for (const p of positions) {
    const id = vehicleIdByIdent.get(p.ident);
    if (id) params.set(`${id}\u0000${Date.parse(p.timestamp)}`, p.params);
  }
  const forgotten: string[] = [];
  for (const entry of allHeard) {
    const key = spanKey(entry.vehicleId, 'live');
    const kept = spans.get(key);
    if (!kept) continue;
    const late = entry.messages.some(
      (m) =>
        m.timestamp.getTime() <= kept.after.getTime() &&
        carriesHeld(params.get(`${entry.vehicleId}\u0000${m.timestamp.getTime()}`)),
    );
    if (late) {
      spans.delete(key);
      forgotten.push(key);
    }
  }
  return forgotten;
}

/**
 * Hands the fixes the batch added to the interval engine, which reads the rows `apply` has already
 * committed. It runs after that transaction, so an engine that fails leaves the stored fixes in place.
 * A redelivered fix is not among them, so the engine never counts the same road twice.
 */
export async function feedEngine(
  { vehicleIdByIdent, written, owed, covering, floor }: Ingested,
  seq: number | undefined,
  run: RunSettings,
  sensors: SensorDefs,
): Promise<Moment[]> {
  const now = new Date();
  const allHeard = toVehicleMessages(written.added, vehicleIdByIdent);
  const perVehicle = toVehicleMessages(written.fresh, vehicleIdByIdent);
  if (allHeard.length === 0 && perVehicle.length === 0) return [];
  const forgotten = forgetLateHeld(allHeard, written.added, vehicleIdByIdent);
  const heardPositions = written.added.filter((p) => {
    const stamp = Date.parse(p.timestamp);
    const received = Math.min(Date.parse(p.receivedAt), now.getTime());
    return stamp <= received + limits.units.fixAhead && (!floor || stamp >= floor.getTime());
  });
  const heard = toVehicleMessages(heardPositions, vehicleIdByIdent);
  let sensed: Moment[] = [];
  try {
    /// Every message, a fix or not, may carry a reading the unit shows.
    if (allHeard.length > 0)
      sensed = await keepReadings(allHeard, written.storedBefore, seq, sensors);
    if (heard.length === 0 && perVehicle.length === 0) return sensed;
    const freshById = new Map(perVehicle.map((entry) => [entry.vehicleId, entry]));
    const ids = [...new Set([...freshById.keys(), ...heard.map((entry) => entry.vehicleId)])];
    const heardRowsById = new Map(
      [...covering].flatMap(([id, rows]) => {
        const heardRows = rows.filter(isHeard);
        return heardRows.length > 0 ? [[id, heardRows] as const] : [];
      }),
    );
    const placedRowsById = new Map(
      [...covering].flatMap(([id, rows]) => {
        const placedRows = rows.filter((row) => !isHeard(row));
        return placedRows.length > 0 ? [[id, placedRows] as const] : [];
      }),
    );
    const hasHeardOf = (id: string) => heardRowsById.has(id);
    const heardIds = ids.filter(hasHeardOf);
    const placedIds = ids.filter((id) => placedRowsById.has(id));
    const rawHeardById = new Map(
      heard
        .filter((entry) => hasHeardOf(entry.vehicleId))
        .map((entry) => [
          entry.vehicleId,
          {
            ...entry,
            messages: entry.messages.map((m) => heardMessage(m, m.positionValid)),
          },
        ]),
    );
    const waiting = new Map<string, Pending>();
    const trips = new Map<string, TripSettings>();
    if (heardIds.length > 0 || placedIds.length > 0) {
      const [foundWaiting, foundTrips] = await Promise.all([pendingReplays(ids), tripsOf(ids)]);
      for (const [id, state] of foundWaiting) waiting.set(id, state);
      for (const [id, state] of foundTrips) trips.set(id, state);
    }
    const lastSweep = heardIds.length > 0 || placedIds.length > 0 ? await lastSweepAt() : undefined;
    const [sweptEnds, sweptPlacedEnds] = await Promise.all([
      sweptAlertEnds(heardIds, rawHeardById, heardRowsById, trips, lastSweep),
      sweptAlertEnds(placedIds, freshById, placedRowsById, trips, lastSweep, true),
    ]);
    /// Decisions only ask which alert hears a message where a sweep closed one of its episodes or
    /// a held moment names it; those units read their sensor values in one batch first.
    const heardInputs = heardIds.flatMap((id) => {
      const pending = waiting.get(id);
      if (!pending?.heardOnly && (pending?.began || pending?.next || pending?.heard?.next))
        return [];
      const waits = pending?.began === undefined && pending?.heard?.next === undefined;
      const named = waits && pending?.heard?.heldUntil !== undefined;
      const closed = (sweptEnds?.get(id)?.size ?? 0) > 0;
      const entry = rawHeardById.get(id);
      return entry && (named || closed) ? [entry] : [];
    });
    const heardRead =
      heardInputs.length > 0 ? await decisionInputs(heardInputs, covering, sensors) : [];
    const enriched = new Map(heardRead.map((entry) => [entry.vehicleId, entry]));
    const heardById = new Map(
      [...rawHeardById].map(([id, entry]) => [id, enriched.get(id) ?? entry]),
    );
    const skipped = new Set<string>();
    const heardHeld = new Set<string>();
    const heldHeard = new Map<string, [Date, Date]>();
    for (const id of [...new Set([...heardIds, ...placedIds])]) {
      const placedRaw = freshById.get(id);
      const heardRaw = heardById.get(id);
      if (!placedRaw && !heardRaw) continue;
      const ident = (heardRaw?.messages[0] ?? placedRaw?.messages[0])?.ident ?? '';
      const decision = decideFeed(
        waiting.get(id),
        placedRaw,
        heardRaw,
        hasHeardOf(id),
        written.prior.get(placedRaw?.messages[0]?.ident ?? ''),
        written.heardBefore.get(ident),
        trips.get(id) ?? TRIP_DEFAULTS,
        now,
        lastSweep,
        {
          rows: heardRowsById.get(id),
          ends: sweptEnds?.get(id),
        },
        undefined,
        placedRowsById.get(id) ?? [],
        sweptPlacedEnds?.get(id),
      );
      if (decision.kind === 'replay') {
        const { from, notFed, threads, heardAsk } = decision;
        await requestReplay(id, from, notFed, threads === 'heard', heardAsk);
        if (threads === 'both') skipped.add(id);
        else heardHeld.add(id);
      } else if (decision.kind === 'feed' && !decision.heard) {
        heardHeld.add(id);
        const messages = heardRaw?.messages ?? placedRaw?.messages ?? [];
        const first = messages[0];
        const last = messages.at(-1);
        if (first && last) heldHeard.set(id, [first.timestamp, last.timestamp]);
      }
    }
    const messageKey = (m: VehicleMessages['messages'][number]) =>
      `${m.ident}\u0000${m.timestamp.getTime()}`;
    const inputs: VehicleMessages[] = [];
    for (const id of ids) {
      /// A unit bound for a recompute, or whose heard thread is held while its placed one feeds
      /// live, still has its fixes' sensor columns written now, read from those fixes alone so an
      /// old message does not widen the read.
      if (skipped.has(id) || heardHeld.has(id) || !hasHeardOf(id)) {
        const entry = freshById.get(id);
        if (entry) inputs.push(entry);
        continue;
      }
      const placedRaw = freshById.get(id);
      const heardRaw = heardById.get(id);
      if (!placedRaw && !heardRaw) continue;
      const merged = new Map<string, VehicleMessages['messages'][number]>();
      for (const entry of [heardRaw, placedRaw])
        for (const m of entry?.messages ?? [])
          if (!merged.has(messageKey(m))) merged.set(messageKey(m), m);
      const messages = [...merged.values()].sort(
        (a, b) => a.timestamp.getTime() - b.timestamp.getTime(),
      );
      inputs.push({ vehicleId: id, organizationId: id, messages });
    }
    const read =
      inputs.length > 0 ? await engineInputs(inputs, undefined, undefined, sensors, covering) : [];
    const placedFeed: VehicleMessages[] = [];
    const heardFeed: VehicleMessages[] = [];
    for (const entry of read) {
      if (skipped.has(entry.vehicleId)) continue;
      if (!hasHeardOf(entry.vehicleId)) {
        placedFeed.push(entry);
        continue;
      }
      const placedKeys = new Set((freshById.get(entry.vehicleId)?.messages ?? []).map(messageKey));
      const heardKeys = new Set((heardById.get(entry.vehicleId)?.messages ?? []).map(messageKey));
      const placed = entry.messages.filter((m) => placedKeys.has(messageKey(m)));
      if (placed.length > 0) placedFeed.push({ ...entry, messages: placed });
      if (heardHeld.has(entry.vehicleId)) continue;
      const heardMessages = entry.messages.filter((m) => heardKeys.has(messageKey(m)));
      if (heardMessages.length > 0)
        heardFeed.push({
          ...entry,
          messages: heardMessages.map((m) => heardMessage(m, m.positionValid)),
        });
    }
    if (placedFeed.length > 0 || heardFeed.length > 0)
      /// Inside the try: a firing not written is written by the recompute, whose transitions carry
      /// the same ids, so none is lost and none doubled.
      await fireTransitions(
        await feed(
          placedFeed,
          heardFeed,
          written.prior,
          written.heardBefore,
          covering,
          now,
          heldHeard,
          sweptEnds,
          run,
        ),
        undefined,
        undefined,
        undefined,
        false,
        undefined,
        run,
      );
  } catch (err) {
    /// The positions are stored and the next sweep recomputes the units from them, so a failed run
    /// must not answer the gateway with an error and have it resend a batch it delivered correctly.
    failed('engine failed', err);
    await replayOwed(owed);
  } finally {
    /// The late span engineInputs just read must not become the live memory either.
    for (const key of forgotten) spans.delete(key);
  }
  return sensed;
}
