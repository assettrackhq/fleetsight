// The reading tools: what each takes, the scope its key wants and the domain call behind it.
import type { ToolShape } from '../shapes.js';
import { ALERT_READS } from './alerts.js';
import { COMMAND_READS } from './commands.js';
import { DASHBOARD_READS } from './dashboards.js';
import { EVENT_READS } from './events.js';
import { REPORT_READS } from './reports.js';
import { SENSOR_READS } from './sensors.js';
import { SETTINGS_READS } from './settings.js';
import { UNIT_READS } from './units.js';
import { ZONE_READS } from './zones.js';

export const READS: Record<string, ToolShape> = {
  describe_schema: SETTINGS_READS.describe_schema!,
  list_units: UNIT_READS.list_units!,
  list_unit_groups: UNIT_READS.list_unit_groups!,
  list_zones: ZONE_READS.list_zones!,
  list_zone_groups: ZONE_READS.list_zone_groups!,
  zone_visits: ZONE_READS.zone_visits!,
  list_alerts: ALERT_READS.list_alerts!,
  alert_firings: ALERT_READS.alert_firings!,
  list_commands: COMMAND_READS.list_commands!,
  test_alert: ALERT_READS.test_alert!,
  list_events: EVENT_READS.list_events!,
  get_idling: UNIT_READS.get_idling!,
  find_nearest_units: UNIT_READS.find_nearest_units!,
  get_fleet_digest: EVENT_READS.get_fleet_digest!,
  get_event: EVENT_READS.get_event!,
  get_unit: UNIT_READS.get_unit!,
  list_trips: UNIT_READS.list_trips!,
  get_trip_thread: UNIT_READS.get_trip_thread!,
  read_sensors: SENSOR_READS.read_sensors!,
  list_sensor_config: SENSOR_READS.list_sensor_config!,
  read_device_log: UNIT_READS.read_device_log!,
  list_people: SETTINGS_READS.list_people!,
  get_settings: SETTINGS_READS.get_settings!,
  list_saved_reports: SETTINGS_READS.list_saved_reports!,
  list_audit: SETTINGS_READS.list_audit!,
  run_report: REPORT_READS.run_report!,
  list_dashboards: DASHBOARD_READS.list_dashboards!,
  run_dashboard: DASHBOARD_READS.run_dashboard!,
};
