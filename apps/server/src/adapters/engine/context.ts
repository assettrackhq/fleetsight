// The engine's port onto this install's database: profiles, per-device state and intervals.
// Batch reads are keyed device then name; interval writes must survive a retry.

import { and, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  type AnalysisProfileKind,
  type DriverSpan,
  type EngineContext,
  type EngineGeofenceShape,
  type EngineLogger,
  type IntervalRecord,
  type ResolvedProfile,
  resolveProfile,
  type SensorDefinitions,
  type StatesByDevice,
  type StateWrite,
} from 'fleet-telematics-engine';
import { columns, db } from '../../db/client.js';
import { calcState, interval } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { CALCULATORS_LAYER } from './calculators.js';

/**
 * The engine groups everything by tenant, and a self-hosted install is one tenant. Whoever calls the
 * engine passes this, so the ingest route and the sweep job cannot drift onto different names.
 */
export const TENANT = 'fleetsight-core';

const log: EngineLogger = {
  warn: (context, message) => console.warn(message, context),
};

export const engineContext: EngineContext = {
  log,

  async profiles<K extends AnalysisProfileKind>(
    kind: K,
    deviceIds: string[],
  ): Promise<Map<string, ResolvedProfile<K>>> {
    // One install, one profile; per-vehicle overrides are not a thing here yet.
    const profile = resolveProfile(kind, kind === 'calculators' ? [CALCULATORS_LAYER] : []);
    return new Map(deviceIds.map((deviceId) => [deviceId, profile] as const));
  },

  async geofences(): Promise<Map<string, EngineGeofenceShape[]>> {
    // No geofences in this install.
    return new Map();
  },

  async driverSpans(): Promise<Map<string, DriverSpan[]>> {
    // No drivers in this install.
    return new Map();
  },

  async sensorDefinitions(): Promise<Map<string, SensorDefinitions>> {
    // No custom sensor calibration in this install.
    return new Map();
  },

  states: {
    async getBatch<T>(names: string[], deviceIds: string[]): Promise<StatesByDevice<T>> {
      const states: StatesByDevice<T> = new Map();
      // An inArray over an empty list is a query that cannot match.
      if (names.length === 0 || deviceIds.length === 0) return states;

      const rows = await db
        .select(columns(calcState))
        .from(calcState)
        .where(
          and(
            inArray(calcState.deviceKey, deviceIds),
            inArray(calcState.name, names),
            /// A row past its TTL reads as absent: resuming from stale state is worse than starting
            /// cold.
            or(isNull(calcState.expiresAt), gt(calcState.expiresAt, new Date())),
          ),
        );

      for (const row of rows) {
        let byName = states.get(row.deviceKey);
        if (byName === undefined) {
          byName = new Map();
          states.set(row.deviceKey, byName);
        }
        byName.set(row.name, row.state as T);
      }

      return states;
    },

    async setBatch(writes: StateWrite[]): Promise<void> {
      if (writes.length === 0) return;

      const now = Date.now();
      const updatedAt = new Date(now);
      /// One statement may not touch a row twice, so the last write to a key wins here, as it would
      /// have one statement at a time.
      const byKey = new Map<string, StateWrite>();
      for (const write of writes)
        byKey.set(`${write.deviceKey}\u0000${write.calculatorName}`, write);
      await db
        .insert(calcState)
        .values(
          [...byKey.values()].map((write) => ({
            deviceKey: write.deviceKey,
            name: write.calculatorName,
            state: write.state,
            updatedAt,
            expiresAt:
              write.ttlSeconds === undefined ? null : new Date(now + write.ttlSeconds * 1000),
          })),
        )
        .onConflictDoUpdate({
          target: [calcState.deviceKey, calcState.name],
          /// `expiresAt` is in the set so a write without a TTL clears the old one.
          set: {
            state: sql`excluded.state`,
            updatedAt: sql`excluded.updated_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        });
    },
  },

  intervals: {
    async write(records: IntervalRecord[]): Promise<void> {
      if (records.length === 0) return;

      // `tenantId` is one tenant and `driverId` has no table here, so both are dropped.
      await db
        .insert(interval)
        .values(
          records.map((record) => ({
            id: newId(),
            vehicleId: record.deviceId,
            type: record.type,
            severity: record.severity,
            begin: record.begin,
            end: record.end,
            partitionKey: record.partition ?? '',
            calculatorVersion: record.calculatorVersion ?? null,
            metrics: record.metrics,
          })),
        )
        /// The engine stores state before intervals, so a crash may replay this record.
        .onConflictDoNothing();
    },
  },
};
