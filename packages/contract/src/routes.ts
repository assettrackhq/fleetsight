// The whole HTTP surface in one table, assembled from the areas. Nothing is declared here: a row
// lives beside the schemas it answers with, and this file only puts the areas in mount order.
import { AUTH_ROUTES } from './access.js';
import { ALERT_ROUTES } from './alerts.js';
import { ALERT_TEST_ROUTES } from './alertTest.js';
import { API_REQUEST_ROUTES } from './apiRequests.js';
import { BRAND_ROUTES } from './brand.js';
import { COMMAND_ROUTES } from './commands.js';
import { COMMAND_TEMPLATE_ROUTES } from './commandTemplates.js';
import { DASHBOARD_ROUTES } from './dashboards.js';
import { DEVICE_ROUTES } from './device.js';
import { DRIVER_GROUP_ROUTES } from './driverGroups.js';
import { DRIVER_ROUTES } from './drivers.js';
import { EVENT_ROUTES } from './events.js';
import { FLEET_ROUTES } from './fleet.js';
import { KEY_ROUTES } from './keys.js';
import { LIVE_ROUTES } from './live.js';
import { MEDIA_ROUTES } from './media/index.js';
import { PASSKEY_ROUTES } from './passkeys.js';
import { PEOPLE_ROUTES } from './people.js';
import { PUSH_ROUTES } from './push.js';
import { REPORT_SCHEDULE_ROUTES } from './report-schedules.js';
import { REPORT_ROUTES } from './reports.js';
import type { Route } from './route.js';
import { SD_ROUTES } from './sd.js';
import { SENSOR_ROUTES } from './sensors.js';
import { SENSOR_TEMPLATE_ROUTES } from './sensorTemplates.js';
import { SETTINGS_ROUTES } from './settings.js';
import { STREAM_ROUTES } from './stream.js';
import { SYSTEM_ROUTES } from './system.js';
import { TACHO_ROUTES } from './tacho.js';
import { TACHO_COMPLIANCE_ROUTES } from './tachoCompliance.js';
import { TACHO_DUE_ROUTES } from './tachoDue.js';
import { TACHO_SYNC_ROUTES } from './tachoSync.js';
import { TELEMETRY_ROUTES } from './telemetry.js';
import { TIME_ALERT_ROUTES } from './time-alerts.js';
import { TRASH_ROUTES } from './trash.js';
import { TRIP_ROUTES } from './trips.js';
import { UNIT_GROUP_ROUTES } from './unitGroups.js';
import { UNIT_IMPORT_ROUTES } from './unitImport.js';
import { UNIT_VIEW_ROUTES } from './unitViews.js';
import { WEBHOOK_ROUTES } from './webhooks.js';
import { ZONE_GROUP_ROUTES, ZONE_ROUTES } from './zones.js';

export type { Route, RouteKind } from './route.js';

export const ROUTES: Route[] = [
  ...SYSTEM_ROUTES,
  ...AUTH_ROUTES,
  ...PASSKEY_ROUTES,
  ...PEOPLE_ROUTES,
  ...KEY_ROUTES,
  ...API_REQUEST_ROUTES,
  ...DEVICE_ROUTES,
  ...SETTINGS_ROUTES,
  ...BRAND_ROUTES,
  ...COMMAND_ROUTES,
  ...COMMAND_TEMPLATE_ROUTES,
  ...UNIT_VIEW_ROUTES,
  ...UNIT_GROUP_ROUTES,
  ...ZONE_ROUTES,
  ...ZONE_GROUP_ROUTES,
  ...DRIVER_GROUP_ROUTES,
  ...DRIVER_ROUTES,
  ...TACHO_ROUTES,
  ...TACHO_DUE_ROUTES,
  ...TACHO_SYNC_ROUTES,
  ...TACHO_COMPLIANCE_ROUTES,
  ...ALERT_ROUTES,
  ...ALERT_TEST_ROUTES,
  ...TIME_ALERT_ROUTES,
  ...WEBHOOK_ROUTES,
  ...TRASH_ROUTES,
  ...UNIT_IMPORT_ROUTES,
  ...FLEET_ROUTES,
  ...TELEMETRY_ROUTES,
  ...SENSOR_ROUTES,
  ...SENSOR_TEMPLATE_ROUTES,
  ...TRIP_ROUTES,
  ...EVENT_ROUTES,
  ...MEDIA_ROUTES,
  ...SD_ROUTES,
  ...REPORT_ROUTES,
  ...DASHBOARD_ROUTES,
  ...LIVE_ROUTES,
  ...STREAM_ROUTES,
  ...PUSH_ROUTES,
  ...REPORT_SCHEDULE_ROUTES,
];

export function routeFor(method: Route['method'], path: string): Route | undefined {
  return ROUTES.find((r) => r.method === method && r.path === path);
}
