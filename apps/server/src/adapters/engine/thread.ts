// One of the engine's two threads on the same database: a feeder that resolves only that thread's
// calculators and drops only their pending state, so a silence closed in one leaves the other alone.

import type { AnalysisProfileKind, ResolvedProfile } from 'fleet-telematics-engine';
import type { Feeder } from './feed.js';

export type KeepSlug = (vehicleId: string, slug: string) => boolean;

/// Wraps `feeder` so `context.profiles('calculators')` keeps only the slugs `keep` names and
/// `dropPending` clears only those calculators' states.
export function threadFeeder(feeder: Feeder, keep: KeepSlug): Feeder {
  const namesOf = async (vehicleId: string): Promise<Set<string>> => {
    const profiles = await feeder.context.profiles('calculators', [vehicleId]);
    const config = (profiles.get(vehicleId)?.config ?? {}) as Record<string, unknown>;
    return new Set(
      Object.keys(config)
        .filter((slug) => keep(vehicleId, slug))
        .map((slug) => `interval:${slug}`),
    );
  };
  return {
    context: {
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
    },
    async dropPending(vehicleId) {
      await feeder.dropPending(vehicleId, await namesOf(vehicleId));
    },
  };
}
