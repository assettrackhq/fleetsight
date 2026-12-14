// The writing tools: a review, a footage pull, a share link, a report run and a saved report.
// Each one is the console's own domain call, so an agent and a person cannot write differently.
import type { ToolShape } from '../shapes.js';
import { ALERT_WRITES } from './alerts.js';
import { DASHBOARD_WRITES } from './dashboards.js';
import { EVENT_WRITES } from './events.js';
import { REPORT_WRITES } from './reports.js';
import { SETTINGS_WRITES } from './settings.js';
import { UNIT_GROUP_WRITES } from './unitGroups.js';
import { UNIT_WRITES } from './units.js';
import { VIDEO_WRITES } from './video.js';
import { ZONE_GROUP_WRITES } from './zoneGroups.js';
import { ZONE_WRITES } from './zones.js';

export const WRITES: Record<string, ToolShape> = {
  ...EVENT_WRITES,
  ...VIDEO_WRITES,
  ...REPORT_WRITES,
  ...DASHBOARD_WRITES,
  ...UNIT_WRITES,
  ...UNIT_GROUP_WRITES,
  ...ZONE_WRITES,
  ...ALERT_WRITES,
  ...ZONE_GROUP_WRITES,
  ...SETTINGS_WRITES,
};
