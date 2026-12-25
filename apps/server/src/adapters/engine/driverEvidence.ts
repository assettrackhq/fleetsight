import type { AlertUnits } from '@routly/contract';
import type { NormalizedMessage } from 'fleet-telematics-engine';
import type { AlertRow } from '../../db/schema.js';
import type { DriverSpan } from '../../domain/drivers/index.js';
import type { Feeder } from './feed.js';

export const driverEvidenceKey = (id: string) => `driverScope_${id}`;
export const hasAlertDriverScope = (
  scope: Pick<AlertUnits, 'driverIds' | 'driverGroupIds'>,
): boolean => (scope.driverIds?.length ?? 0) + (scope.driverGroupIds?.length ?? 0) > 0;

export async function alertDriverMatches(
  scope: AlertUnits,
  vehicleId: string,
  at: Date,
): Promise<boolean> {
  const { alertDriverMatches } = await import('../../domain/alerts/index.js');
  return alertDriverMatches(scope, vehicleId, at);
}

type Span = DriverSpan;
type Scoped = { history: Span[]; driverIds: Set<string>; groupIds: Set<string> };

export function scopedAlert(row: AlertRow): boolean {
  return (
    hasAlertDriverScope(row.units) &&
    (row.trigger.kind === 'speed' || row.trigger.kind === 'sensor')
  );
}

const at = (history: Span[], timestamp: Date) =>
  history.filter((one) => one.from <= timestamp.getTime() && timestamp.getTime() < one.to).at(-1);

function markers(histories: ReadonlyMap<string, Scoped>, timestamp: Date) {
  return Object.fromEntries(
    [...histories].map(([rule, scope]) => {
      const assigned = at(scope.history, timestamp);
      const match =
        assigned &&
        (scope.driverIds.has(assigned.driverId) ||
          assigned.groupIds.some((id) => scope.groupIds.has(id)));
      return [driverEvidenceKey(rule), match ? 1 : 0];
    }),
  );
}

function sample(
  message: NormalizedMessage,
  timestamp: Date,
  rawData: Record<string, unknown>,
): NormalizedMessage {
  return {
    ...message,
    timestamp,
    deviceId: undefined,
    rawData: { ...message.rawData, ...rawData },
  };
}

export function annotateDriverMessages(
  messages: NormalizedMessage[],
  histories: ReadonlyMap<string, Scoped>,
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
  for (const message of messages) {
    if (previous) {
      const before = previous.timestamp.getTime();
      const now = message.timestamp.getTime();
      for (const boundary of boundaries) {
        if (boundary > before && boundary < now)
          out.push(sample(previous, new Date(boundary), markers(histories, new Date(boundary))));
      }
    }
    out.push(sample(message, message.timestamp, markers(histories, message.timestamp)));
    previous = message;
  }
  return out;
}

/// This feeder is shared by live and replay. A current roster applies to stored temporal assignment
/// evidence; its use is bounded to supported, non-place-scoped alerts. No other calculator pays it.
export async function driverFeeder(
  feeder: Feeder,
  covering: Map<string, AlertRow[]>,
): Promise<Feeder> {
  // Engine construction registers trash on the domain side; history is read only when a feed starts.
  const { temporalDrivers } = await import('../../domain/drivers/index.js');
  const histories = new Map<string, Map<string, Scoped>>();
  for (const [unit, rows] of covering) {
    const scoped = rows.filter(scopedAlert);
    if (scoped.length === 0) continue;
    histories.set(unit, new Map());
    for (const row of scoped)
      histories.get(unit)?.set(row.id, {
        history: await temporalDrivers(unit, 0, Date.now()),
        driverIds: new Set(row.units.driverIds ?? []),
        groupIds: new Set(row.units.driverGroupIds ?? []),
      });
  }
  return {
    ...feeder,
    annotate: (entries) =>
      entries.map((entry) => ({
        ...entry,
        messages: annotateDriverMessages(
          entry.messages,
          histories.get(entry.vehicleId) ?? new Map(),
        ),
      })),
  };
}
