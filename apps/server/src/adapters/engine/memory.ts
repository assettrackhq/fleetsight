// The engine over one unit with nothing kept: its states in a Map and its intervals let go, so an
// alert can be run over stored history without touching the unit's real state.

import {
  type AnalysisProfileKind,
  type EngineGeofenceShape,
  type ResolvedProfile,
  resolveProfile,
  type StatesByDevice,
} from 'fleet-telematics-engine';
import type { AlertRow } from '../../db/schema.js';
import { alertCalculator, alertSlug } from './alerts.js';
import { CALCULATORS_LAYER, calculatorsFor } from './calculators.js';
import { tripsOf, withIgnition } from './context.js';
import { type Feeder, MONITOR_STATE, type Partitioned } from './feed.js';
import { jobContext } from './jobContext.js';
import { TRIP_DEFAULTS } from './tripSettings.js';

/// The slug a tested alert's calculator runs under; its transitions name the alert `test`.
export const TEST_ALERT = 'test';

/// A feeder whose every unit resolves to `profile`, tests its fixes against `extra` beside its own
/// zones, and whose states live only as long as it does. Nothing it does writes the database.
export function memoryFeeder(
  profile: ResolvedProfile<'calculators'>,
  extra: EngineGeofenceShape[] = [],
): Feeder {
  const states = new Map<string, Map<string, unknown>>();
  return {
    context: {
      ...jobContext,
      async profiles<K extends AnalysisProfileKind>(kind: K, deviceIds: string[]) {
        if (kind !== 'calculators') return await jobContext.profiles(kind, deviceIds);
        return new Map(deviceIds.map((id) => [id, profile as unknown as ResolvedProfile<K>]));
      },
      async geofences(unitIds: string[]) {
        const own = await jobContext.geofences(unitIds);
        if (extra.length === 0) return own;
        return new Map(
          unitIds.map((id) => {
            const shapes = own.get(id) ?? [];
            const have = new Set(shapes.map((shape) => shape.id));
            return [id, [...shapes, ...extra.filter((shape) => !have.has(shape.id))]];
          }),
        );
      },
      states: {
        async getBatch<T>(names: string[], deviceIds: string[]): Promise<StatesByDevice<T>> {
          const out: StatesByDevice<T> = new Map();
          for (const deviceId of deviceIds) {
            const held = states.get(deviceId);
            const byName = new Map<string, T>();
            for (const name of names)
              if (held?.has(name)) byName.set(name, structuredClone(held.get(name)) as T);
            if (byName.size > 0) out.set(deviceId, byName);
          }
          return out;
        },
        async setBatch(writes) {
          for (const write of writes) {
            const held = states.get(write.deviceKey) ?? new Map();
            held.set(write.calculatorName, structuredClone(write.state));
            states.set(write.deviceKey, held);
          }
        },
      },
      intervals: { write: async () => {}, removeEngineWritten: async () => 0 },
    },
    async dropPending(vehicleId, names) {
      for (const [name, state] of states.get(vehicleId) ?? []) {
        if (!name.startsWith('interval:') || name === MONITOR_STATE) continue;
        if (names && !names.has(name)) continue;
        const open = Object.entries(state as Partitioned).filter(([, part]) => part.openedAt);
        states.get(vehicleId)?.set(name, Object.fromEntries(open));
      }
    },
  };
}

/**
 * The unit's calculators as it resolves them, with the draft's calculator over them under the
 * `test` slug; undefined when the draft's trigger has none. The unit's own calculators stay in, as
 * they run live, so the draft follows its trip, idling or stop as it would.
 */
export async function draftProfile(
  vehicleId: string,
  draft: Pick<AlertRow, 'name' | 'level' | 'trigger' | 'timing' | 'filters'> &
    Partial<Pick<AlertRow, 'id' | 'units'>>,
  zone: string,
  members: Map<string, string[]> = new Map(),
): Promise<ResolvedProfile<'calculators'> | undefined> {
  const [trips, ignition] = await Promise.all([tripsOf([vehicleId]), withIgnition([vehicleId])]);
  const unit = calculatorsFor(trips.get(vehicleId) ?? TRIP_DEFAULTS, ignition.has(vehicleId));
  const layers = [CALCULATORS_LAYER, unit];
  const slug = alertSlug(TEST_ALERT);
  const made = alertCalculator(
    draft,
    slug,
    resolveProfile('calculators', layers).config,
    zone,
    members,
  );
  if (!made) return undefined;
  return resolveProfile('calculators', [
    ...layers,
    { scope: 'VEHICLE', id: 'alerts', config: { [slug]: made } },
  ]);
}
