// One of the engine's two threads on the same database: a feeder that resolves only that thread's
// calculators and drops only their pending state, so a silence closed in one leaves the other alone.

import type {
  AnalysisProfileKind,
  EngineGeofenceShape,
  NormalizedMessage,
  ResolvedProfile,
} from 'fleet-telematics-engine';
import type { Feeder } from './feed.js';
import { fixOf, type Placed } from './fixJumps.js';
import { heardMessage } from './message.js';

/// The heard thread's messages: it hears every one, but a fix the placed thread does not keep has no
/// place to report.
export function unplaceJumps(messages: NormalizedMessage[], kept: Placed[]): NormalizedMessage[] {
  const times = new Set(kept.map((one) => one.timestamp.getTime()));
  return messages.map((m) => heardMessage(m, times.has(m.timestamp.getTime()) || !fixOf(m)));
}

export type Thread = 'placed' | 'heard';

export type KeepSlug = (vehicleId: string, slug: string) => boolean;

/// The engine's memories that belong to the placed thread alone.
const MEMORIES = new Set(['geofence-memory', 'gps-harsh-fallback']);

/**
 * Wraps `feeder` so `context.profiles('calculators')` keeps only the slugs `keep` names and
 * `dropPending` clears only those calculators' states. The heard thread also gets no geofences and
 * neither reads nor writes the placed thread's memories: the engine's zone tracker only moves when
 * a geofence is present and its GPS harsh fallback only runs for a calculator that scores, so
 * neither can write one here.
 */
export function threadFeeder(feeder: Feeder, keep: KeepSlug, heard = false): Feeder {
  const namesOf = async (vehicleId: string): Promise<Set<string>> => {
    const profiles = await feeder.context.profiles('calculators', [vehicleId]);
    const config = (profiles.get(vehicleId)?.config ?? {}) as Record<string, unknown>;
    return new Set(
      Object.keys(config)
        .filter((slug) => keep(vehicleId, slug))
        .map((slug) => `interval:${slug}`),
    );
  };
  const context = {
    ...feeder.context,
    async profiles<K extends AnalysisProfileKind>(kind: K, deviceIds: string[]) {
      const profiles = await feeder.context.profiles(kind, deviceIds);
      if (kind !== 'calculators') return profiles;
      const out = new Map<string, ResolvedProfile<K>>();
      for (const deviceId of deviceIds) {
        const profile = profiles.get(deviceId);
        if (!profile) continue;
        const config = Object.fromEntries(
          Object.entries(profile.config as Record<string, unknown>).filter(([slug]) =>
            keep(deviceId, slug),
          ),
        );
        out.set(deviceId, { ...profile, config } as unknown as ResolvedProfile<K>);
      }
      return out;
    },
  } as typeof feeder.context;
  if (heard) {
    const states = feeder.context.states;
    context.geofences = async (): Promise<Map<string, EngineGeofenceShape[]>> => new Map();
    context.states = {
      async getBatch<T>(names: string[], deviceIds: string[]) {
        return states.getBatch<T>(
          names.filter((name) => !MEMORIES.has(name)),
          deviceIds,
        );
      },
      async setBatch(writes) {
        const kept = writes.filter((write) => !MEMORIES.has(write.calculatorName));
        if (kept.length > 0) await states.setBatch(kept);
      },
    };
  }
  return {
    ...feeder,
    ...context,
    async dropPending(vehicleId) {
      await feeder.dropPending(vehicleId, await namesOf(vehicleId));
    },
  };
}
