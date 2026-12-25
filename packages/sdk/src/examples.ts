// Copyable examples for HTTP clients: these are the exact contract bodies, not SDK-local replicas.
// The console currently creates these through /v1/reports and /v1/alerts.
import type { AlertBody, ReportTemplate } from '@routly/contract';

export function groupTripReport(driverGroupIds: string[]): ReportTemplate {
  return {
    source: 'trips',
    driverGroupIds,
    groupBy: ['day', 'unitId', 'driverGroup'].map((field) => ({ field })),
    metrics: [{ field: 'durationMin', agg: 'sum' }],
    totals: true,
  };
}

/** Only a signed-in owner/operator with drivers.read may select driver groups. Current membership
 * is evaluated on every run, while the trip retains its record-time temporal assignment. Every
 * interval is attributed once across additive totals, though it can be visible in several groups. */
export const exampleReports = {
  nightDrivers: {
    source: 'events' as const,
    driverIds: ['driver-from-current-roster'],
    groupBy: ['driverId', 'day'].map((field) => ({ field })),
    columns: ['unit', 'at', 'driver', 'driverGroup'],
  } satisfies ReportTemplate,
};

/** Supported alert kinds are speed and sensor, including an ignition sensor. Missing attribution,
 * a deleted driver/group, or a group with no current matches never widens the unit scope. */
export function ignitionAlertForGroup(driverGroupId: string): AlertBody {
  return {
    name: 'Ignition with a current group driver',
    enabled: true,
    level: 'high',
    units: { unitIds: [], groupIds: [], driverGroupIds: [driverGroupId] },
    trigger: { kind: 'sensor', sensor: 'ignition', test: 'on' },
    filters: [],
    timing: { forAtLeastS: 0, ignoreUnderS: 0, cooldownMin: 0, capPerDay: null },
    edges: ['start'],
    actions: [{ kind: 'task', assignee: null, note: '' }],
    activeFrom: null,
    activeTo: null,
  };
}
