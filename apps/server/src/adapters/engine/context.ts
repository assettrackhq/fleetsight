// The engine's port onto this install's database: profiles, per-device state and intervals.
// Batch reads are keyed device then name; interval writes must survive a retry.

import { and, eq, exists, gt, inArray, isNull, or, sql } from 'drizzle-orm';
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
import { SECOND_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import {
  type AlertRow,
  calcState,
  interval,
  sensor,
  sensorTemplateEntry,
  vehicle,
} from '../../db/schema.js';
import { installZone, type RunSettings } from '../../domain/settings/index.js';
import { newId } from '../../infra/id.js';
import { alertsFor, alertsLayer } from './alerts.js';
import { geofencesFor, hasPlace } from './alertZones.js';
import { CALCULATORS_LAYER, calculatorsFor } from './calculators.js';
import { countedKm } from './counter.js';
import { TRIP_DEFAULTS, type TripSettings, tripSettingsOf } from './tripSettings.js';
import { zoneMembers } from './zones.js';

/**
 * The tenant the sweeper's devices carry. The engine writes it onto intervals, which drop it, and
 * asks nothing by it: a batch fed to the engine names each unit as its own tenant instead (see
 * `toVehicleMessages`), because the engine asks for geofences by tenant and a zone covers units.
 */
export const TENANT = 'routly-core';

/// Each unit's trip settings, defaults filled in; a unit not found is left out.
export async function tripsOf(vehicleIds: string[]): Promise<Map<string, TripSettings>> {
  if (vehicleIds.length === 0) return new Map();
  const rows = await db
    .select({ id: vehicle.id, trip: vehicle.trip })
    .from(vehicle)
    .where(inArray(vehicle.id, vehicleIds));
  return new Map(rows.map((row) => [row.id, tripSettingsOf(row)]));
}

/// Whether the outer vehicle row has an Ignition sensor, its own or its template's, as a column the
/// unit list selects beside its own. A detached entry is the unit's own sensor by then.
export function ignitionSensor() {
  const own = db
    .select({ one: sql`1` })
    .from(sensor)
    .where(and(eq(sensor.vehicleId, vehicle.id), eq(sensor.type, 'ignition')));
  const followed = db
    .select({ one: sql`1` })
    .from(sensorTemplateEntry)
    .where(
      and(
        eq(sensorTemplateEntry.orgId, vehicle.orgId),
        eq(sensorTemplateEntry.templateId, vehicle.sensorTemplateId),
        eq(sensorTemplateEntry.type, 'ignition'),
        sql`not (${sensorTemplateEntry.id} = any(${vehicle.sensorDetached}))`,
      ),
    );
  return sql<boolean>`(${exists(own)} or ${exists(followed)})`;
}

/// The units that have an Ignition sensor.
export async function withIgnition(vehicleIds: string[]): Promise<Set<string>> {
  if (vehicleIds.length === 0) return new Set();
  const rows = await db
    .select({ id: vehicle.id })
    .from(vehicle)
    .where(and(inArray(vehicle.id, vehicleIds), ignitionSensor()));
  return new Set(rows.map((row) => row.id));
}

/// A trip's distance as `countedKm` gives it. The engine judges the trip's least distance by GPS
/// before this.
function counted(metrics: IntervalRecord['metrics']): IntervalRecord['metrics'] {
  const gps = typeof metrics.distance === 'number' ? metrics.distance : 0;
  return { ...metrics, distance: countedKm(metrics.odometerStart, metrics.odometerEnd, gps) };
}

/// The alerts `profiles` read for its units, kept for the `geofences` call the engine makes next in
/// the same batch, so widening the zones costs no second read. One per organisation, taken once.
/// Relies on the engine's `process()` asking `profiles` before `geofences` for the same units; a
/// `geofences` that finds no slot for its units reads the alerts itself. A `profiles` with no
/// `geofences` after it (a recompute's or one unit's read outside a batch) leaves its slot behind,
/// so a later `geofences` for the same units may read alerts one edit old, once; accepted.
const lastRead = new Map<string, { units: string; alerts: Map<string, AlertRow[]> }>();

/// The context for one batch or sweep, with the zone it already read rather than a setting read of
/// its own for every schedule filter.
export function engineContextIn(run?: RunSettings): EngineContext {
  if (!run) return engineContext;
  const zoneOf = async () => run.timezone;
  return {
    ...engineContext,
    profiles: <K extends AnalysisProfileKind>(kind: K, deviceIds: string[]) =>
      profilesIn(zoneOf, kind, deviceIds),
  };
}

const log: EngineLogger = {
  warn: (context, message) => console.warn(message, context),
};

async function profilesIn<K extends AnalysisProfileKind>(
  zoneOf: () => Promise<string>,
  kind: K,
  deviceIds: string[],
): Promise<Map<string, ResolvedProfile<K>>> {
  if (kind !== 'calculators') {
    const profile = resolveProfile(kind, []);
    return new Map(deviceIds.map((deviceId) => [deviceId, profile] as const));
  }
  const [trips, ignition, alerts] = await Promise.all([
    tripsOf(deviceIds),
    withIgnition(deviceIds),
    alertsFor(deviceIds),
  ]);
  lastRead.set(currentOrg(), { units: deviceIds.join(','), alerts });
  const all = [...alerts.values()].flat();
  const scheduled = all.some((row) => row.filters.some((one) => one.kind === 'schedule'));
  const [zone, members] = await Promise.all([
    scheduled ? zoneOf() : 'UTC',
    all.some(hasPlace) ? zoneMembers() : new Map<string, string[]>(),
  ]);
  return new Map(
    deviceIds.map((deviceId) => {
      const unit = calculatorsFor(trips.get(deviceId) ?? TRIP_DEFAULTS, ignition.has(deviceId));
      const layers = [CALCULATORS_LAYER, unit];
      const covering = alerts.get(deviceId);
      /// An alert that follows the unit's trip, idling or stop copies it as the unit resolves it.
      if (covering)
        layers.push(
          alertsLayer(covering, resolveProfile('calculators', layers).config, zone, members),
        );
      return [deviceId, resolveProfile(kind, layers)] as const;
    }),
  );
}

export const engineContext: EngineContext = {
  log,

  profiles<K extends AnalysisProfileKind>(kind: K, deviceIds: string[]) {
    return profilesIn(installZone, kind, deviceIds);
  },

  /// Asked by tenant, and every batch names each unit as its own: the zones that cover each unit,
  /// and those of the alerts that cover it.
  async geofences(unitIds: string[]): Promise<Map<string, EngineGeofenceShape[]>> {
    const org = currentOrg();
    const held = lastRead.get(org);
    lastRead.delete(org);
    return await geofencesFor(unitIds, held?.units === unitIds.join(',') ? held.alerts : undefined);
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
              write.ttlSeconds === undefined ? null : new Date(now + write.ttlSeconds * SECOND_MS),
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
            metrics: record.type === 'trip' ? counted(record.metrics) : record.metrics,
          })),
        )
        /// The engine stores intervals before state, so a crash may replay this record.
        .onConflictDoNothing();
    },
  },
};
