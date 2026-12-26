import type { AlertUnits } from '@routly/contract';
import type { NormalizedMessage } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import type { AlertRow } from '../../db/schema.js';
import type { DriverSpan } from '../../domain/drivers/index.js';
import { alertSlug, driverBoundaryKey, driverEvidenceKey, scopedAlert } from './alerts.js';
import { calculatorContext, type Feeder } from './feed.js';
import { lastMessageBefore } from './heardReads.js';
import type { VehicleMessages } from './message.js';

/// Loaded only after a heard group proves it has a driver-scoped row.
export async function scopedHeardKeep(
  scope: AlertUnits,
  vehicleId: string,
  messages: NormalizedMessage[],
): Promise<boolean[]> {
  const { alertDriverMatches } = await import('../../domain/alerts/index.js');
  const keep: boolean[] = [];
  for (const message of messages)
    keep.push(await alertDriverMatches(scope, vehicleId, message.timestamp));
  return keep;
}

type Span = DriverSpan;
type Scoped = { history: Span[]; driverIds: Set<string>; groupIds: Set<string> };

const at = (history: Span[], timestamp: Date) =>
  history.find((one) => one.from <= timestamp.getTime() && timestamp.getTime() < one.to);

const selected = (scope: Scoped, timestamp: Date) => {
  const assigned = at(scope.history, timestamp);
  return Boolean(
    assigned &&
      (scope.driverIds.has(assigned.driverId) ||
        assigned.groupIds.some((id) => scope.groupIds.has(id))),
  );
};

const markers = (histories: ReadonlyMap<string, Scoped>, timestamp: Date) =>
  Object.fromEntries(
    [...histories].map(([rule, scope]) => [
      driverEvidenceKey(rule),
      selected(scope, timestamp) ? 1 : 0,
    ]),
  );

function sample(
  message: NormalizedMessage,
  timestamp: Date,
  rawData: Record<string, unknown>,
): NormalizedMessage {
  return {
    ...message,
    timestamp,
    deviceId: undefined,
    rawData: { ...message.rawData, [driverBoundaryKey]: 0, ...rawData },
  };
}

export function annotateDriverMessages(
  messages: NormalizedMessage[],
  histories: ReadonlyMap<string, Scoped>,
  since?: Date,
): NormalizedMessage[] {
  if (histories.size === 0) return messages;
  const boundaries = [
    ...new Set(
      [...histories.values()].flatMap(({ history }) =>
        history.flatMap((one) => [one.from, one.to]),
      ),
    ),
  ].sort();
  const out: NormalizedMessage[] = [];
  let previous: NormalizedMessage | undefined;
  let before = since?.getTime() ?? Number.NEGATIVE_INFINITY;
  for (const message of messages) {
    // A fresh feed needs no mutable cursor or second delivery of the preceding real message. The
    // roster itself supplies selected-loss evidence before its first message; its threshold is
    // inert, and only previously selected membership can have an open episode to close.
    // `since` prevents that prefix being revisited on a later live or replay feed.
    const now = message.timestamp.getTime();
    for (const boundary of boundaries) {
      if (
        boundary > before &&
        boundary < now &&
        [...histories.values()].some(
          (scope) =>
            selected(scope, new Date(boundary - 1)) && !selected(scope, new Date(boundary)),
        )
      )
        out.push(
          sample(previous ?? message, new Date(boundary), {
            ...markers(histories, new Date(boundary)),
            [driverBoundaryKey]: 1,
          }),
        );
    }
    out.push(sample(message, message.timestamp, markers(histories, message.timestamp)));
    previous = message;
    before = now;
  }
  return out;
}

export const driverStarts = (...inputs: VehicleMessages[][]): ReadonlyMap<string, Date> =>
  new Map(
    inputs
      .flat()
      .map((entry) => [
        entry.vehicleId,
        new Date(Math.min(...entry.messages.map((message) => message.timestamp.getTime()))),
      ]),
  );

/// The roster must cover future-stamped fixes accepted within the normal clock-ahead allowance.
export const driverHorizons = (...inputs: VehicleMessages[][]): ReadonlyMap<string, Date> =>
  new Map(
    inputs
      .flat()
      .filter((entry) => entry.messages.length > 0)
      .map((entry) => [
        entry.vehicleId,
        new Date(
          Math.max(...entry.messages.map((message) => message.timestamp.getTime())) +
            limits.units.fixAhead,
        ),
      ]),
  );

/// This feeder is shared by live and replay. A current roster applies to stored temporal assignment
/// evidence; its use is bounded to supported, non-place-scoped alerts. No other calculator pays it.
export async function driverFeeder(
  feeder: Feeder,
  covering: Map<string, Pick<AlertRow, 'id' | 'units' | 'trigger'>[]>,
  messages: VehicleMessages[] = [],
): Promise<Feeder> {
  if (![...covering.values()].some((rows) => rows.some(scopedAlert))) return feeder;
  const starts = driverStarts(messages);
  const horizons = driverHorizons(messages);
  // Engine construction registers trash on the domain side; history is read only when a feed starts.
  const { temporalDrivers } = await import('../../domain/drivers/index.js');
  const histories = new Map<string, Map<string, Scoped>>();
  const specs = new Map<string, Pick<AlertRow, 'id' | 'units' | 'trigger'>[]>();
  for (const [unit, rows] of covering) {
    const scoped = rows.filter(scopedAlert);
    if (scoped.length === 0) continue;
    specs.set(unit, scoped);
    histories.set(unit, new Map());
    const history = await temporalDrivers(
      unit,
      0,
      Math.max(Date.now(), horizons.get(unit)?.getTime() ?? Date.now()),
    );
    for (const row of scoped)
      histories.get(unit)?.set(row.id, {
        history,
        driverIds: new Set(row.units.driverIds ?? []),
        groupIds: new Set(row.units.driverGroupIds ?? []),
      });
  }
  // Each batch can construct its feeder afresh. Its real stored predecessor is the prefix, not a
  // cursor owned by a wrapper that lasts only one batch.
  const prefixes = new Map<string, Date>();
  const devices = await feeder.context.devices.tracked();
  for (const unit of specs.keys()) {
    const from = starts.get(unit);
    const ident = devices.find((one) => one.deviceId === unit)?.ident;
    if (from && ident) {
      const previous = await lastMessageBefore(ident, from);
      if (previous) prefixes.set(unit, previous);
    }
  }
  const driverFeeds = [...specs].flatMap(([unit, rows]) =>
    rows.map((row) => {
      const key = `${unit}:${row.id}`;
      const chooses = (vehicleId: string, slug: string) =>
        vehicleId === unit && slug === alertSlug(row.id);
      const evidence = new Map([[row.id, histories.get(unit)?.get(row.id) as Scoped]]);
      return {
        feeder: {
          ...feeder,
          context: calculatorContext(feeder.context, chooses),
          annotate: (entries: VehicleMessages[]) =>
            entries.flatMap((entry) => {
              if (entry.vehicleId !== unit) return [];
              const scope = evidence.get(row.id);
              const previous = prefixes.get(key) ?? prefixes.get(unit);
              const marked = annotateDriverMessages(entry.messages, evidence, previous).filter(
                (message) =>
                  message.timestamp > (previous ?? new Date(0)) ||
                  message.rawData?.[driverBoundaryKey] !== 1,
              );
              const last = entry.messages.at(-1)?.timestamp;
              if (last) prefixes.set(key, last);
              return [
                {
                  ...entry,
                  // Only an outgoing scope hears this synthetic loss. A real incoming or retained
                  // selection is never advanced at a boundary borrowed from another driver.
                  messages: scope
                    ? marked.filter((message) => {
                        if (message.rawData?.[driverBoundaryKey] !== 1) return true;
                        const at = message.timestamp;
                        return selected(scope, new Date(at.getTime() - 1)) && !selected(scope, at);
                      })
                    : marked,
                },
              ];
            }),
        },
        slugs: [[unit, new Set([alertSlug(row.id)])]] as const,
      };
    }),
  );
  return {
    ...feeder,
    driverFeeds: driverFeeds.map(({ feeder, slugs }) => ({ feeder, slugs: new Map(slugs) })),
  };
}
