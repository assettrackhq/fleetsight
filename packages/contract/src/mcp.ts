// The MCP tool surface: one list of what this install serves over `/v1/mcp` and over stdio, what
// each tool is for, and the action a key must hold to call it. The server dispatches from it, the
// skill document and the README are held to it, and a client can read it without the server.

import type { Action } from './plain/access.js';

export interface McpTool {
  name: string;
  /// One sentence, as the tool list shows it to a model.
  does: string;
  /// The action the caller's key must be allowed, or null for a read every signed-in role may do.
  action: Action | null;
  /// Whether calling it changes something. A write leaves an audit row and takes an idempotency key
  /// where a retry would otherwise say the same thing twice.
  writes: boolean;
}

export const MCP_TOOLS: readonly McpTool[] = [
  {
    name: 'describe_schema',
    does: 'The fields every other tool answers with.',
    action: null,
    writes: false,
  },
  {
    name: 'list_units',
    does: 'Every unit with where it is and what it is doing.',
    action: null,
    writes: false,
  },
  {
    name: 'list_unit_groups',
    does: 'The named groups of units, and who is in each.',
    action: null,
    writes: false,
  },
  {
    name: 'list_zones',
    does: 'The places the fleet names, their shape, the groups they cover and how many units are inside each now.',
    action: null,
    writes: false,
  },
  {
    name: 'list_zone_groups',
    does: 'The named groups of zones, and the zones in each.',
    action: null,
    writes: false,
  },
  {
    name: 'zone_visits',
    does: 'Who was in one zone and for how long, newest first.',
    action: null,
    writes: false,
  },
  {
    name: 'list_alerts',
    does: 'The alerts this install keeps: the units each covers, what triggers it, its level and actions.',
    action: 'alerts.read',
    writes: false,
  },
  {
    name: 'alert_firings',
    does: 'What the alerts fired, newest first, for one alert or all, with each action’s result.',
    action: 'alerts.read',
    writes: false,
  },
  {
    name: 'list_commands',
    does: "A unit's commands, the queued ones first, then newest first: what was asked, its state and the device's reply.",
    action: null,
    writes: false,
  },
  {
    name: 'list_events',
    does: 'Cards, filtered the way the board filters them.',
    action: null,
    writes: false,
  },
  {
    name: 'get_idling',
    does: 'Where the fleet stands still with the engine on, worst first.',
    action: null,
    writes: false,
  },
  {
    name: 'find_nearest_units',
    does: 'The units closest to a point on the map.',
    action: null,
    writes: false,
  },
  {
    name: 'get_fleet_digest',
    does: 'The whole morning question: fleet, attention, cards and driving in one call.',
    action: null,
    writes: false,
  },
  {
    name: 'get_event',
    does: 'One card whole: its clips, its thread and its verdict.',
    action: null,
    writes: false,
  },
  {
    name: 'get_unit',
    does: "One unit's profile, its camera and the SIM's bytes per day.",
    action: null,
    writes: false,
  },
  {
    name: 'list_trips',
    does: 'A unit’s trips on one day, with where each went.',
    action: null,
    writes: false,
  },
  {
    name: 'get_trip_thread',
    does: 'One trip whole: its purpose, its notes and the cards that happened during it.',
    action: null,
    writes: false,
  },
  {
    name: 'read_sensors',
    does: "Each shown sensor of a unit at its last valid value with that message's time, its state and tone, or N/A; or a series over a window. Readings are shown in your units.",
    action: null,
    writes: false,
  },
  {
    name: 'list_sensor_config',
    does: "The sensors set up on a unit: name, type, formula, calibration, bounds, validator and how each value reads, in each sensor's own unit.",
    action: null,
    writes: false,
  },
  {
    name: 'read_device_log',
    does: 'Why a camera was offline: its sessions opening and closing with the reason, and how each command sent to it went.',
    action: null,
    writes: false,
  },
  {
    name: 'list_people',
    does: 'Who holds an account here, and what each may do.',
    action: null,
    writes: false,
  },
  {
    name: 'get_settings',
    does: 'The install’s own settings and your measurement units: name, zone, retention and sharing.',
    action: null,
    writes: false,
  },
  {
    name: 'list_saved_reports',
    does: 'The report templates this install keeps, each a spec with no window.',
    action: null,
    writes: false,
  },
  {
    name: 'list_audit',
    does: 'The audit log, newest first, filtered by action, text and window.',
    action: 'audit.read',
    writes: false,
  },
  {
    name: 'run_report',
    does: 'A saved report template, or a spec, over a window and units.',
    action: 'report.run',
    writes: true,
  },
  {
    name: 'save_report',
    does: 'Keep a report template somebody will want again.',
    action: 'report.save',
    writes: true,
  },
  {
    name: 'list_dashboards',
    does: 'The saved screens this install has, or one screen whole with its definition ready for update_dashboard; look here before saving one.',
    action: 'report.run',
    writes: false,
  },
  {
    name: 'run_dashboard',
    does: 'Every report card and note of a saved screen, over a window you may override.',
    action: 'report.run',
    writes: false,
  },
  {
    name: 'save_dashboard',
    does: 'Keep a screen of cards under a name, visible to the whole install; look for an existing screen first and keep live numbers in report cards, not notes.',
    action: 'report.save',
    writes: true,
  },
  { name: 'review_event', does: 'Judge a card and say why.', action: 'card.write', writes: true },
  {
    name: 'request_footage',
    does: "Pull a window off a unit's card.",
    action: 'sd.request',
    writes: true,
  },
  {
    name: 'share_clip',
    does: 'Make a link with a password and an end date.',
    action: 'media.share',
    writes: true,
  },
  {
    name: 'comment_on_event',
    does: 'Add a line to a card’s thread.',
    action: 'card.write',
    writes: true,
  },
  {
    name: 'comment_on_trip',
    does: 'Add a note to a trip.',
    action: 'card.write',
    writes: true,
  },
  {
    name: 'delete_saved_report',
    does: 'Drop a saved question nobody asks any more.',
    action: 'report.save',
    writes: true,
  },
  {
    name: 'update_saved_report',
    does: 'Rename a saved report, or replace its question; cards showing it follow.',
    action: 'report.save',
    writes: true,
  },
  {
    name: 'update_dashboard',
    does: 'Rename a screen or replace its cards, visible to the whole install; read it first with list_dashboards and keep live numbers in report cards, not notes.',
    action: 'report.save',
    writes: true,
  },
  { name: 'delete_dashboard', does: 'Drop a saved screen.', action: 'report.save', writes: true },
  {
    name: 'add_unit',
    does: 'Register a unit against the ident its camera reports.',
    action: 'settings.write',
    writes: true,
  },
  {
    name: 'import_units',
    does: 'Add and update many units from a list by ident; a dry run says what it would do.',
    action: 'settings.write',
    writes: true,
  },
  {
    name: 'update_unit',
    does: "Change a unit's name, plate, VIN, map icon, colour, channels or trip detection settings; trip speeds and distances are in your units.",
    action: 'settings.write',
    writes: true,
  },
  {
    name: 'remove_unit',
    does: 'Remove a unit, with its trip notes, comments and card pulls; its events and clips stay, unclaimed.',
    action: 'settings.write',
    writes: true,
  },
  {
    name: 'save_unit_group',
    does: 'Make a unit group, or rename one or replace its members.',
    action: 'settings.write',
    writes: true,
  },
  {
    name: 'delete_unit_group',
    does: 'Drop a unit group; its units stay.',
    action: 'settings.write',
    writes: true,
  },
  {
    name: 'save_zone',
    does: 'Draw a zone, a circle, a line with a width or a polygon of one or more parts with holes, or replace one whole; the units it covers have their visits recomputed.',
    action: 'zones.write',
    writes: true,
  },
  {
    name: 'delete_zone',
    does: 'Drop a zone and the visits recorded for it.',
    action: 'zones.write',
    writes: true,
  },
  {
    name: 'save_zone_group',
    does: 'Make a zone group, or rename one or replace its zones.',
    action: 'zones.write',
    writes: true,
  },
  {
    name: 'delete_zone_group',
    does: 'Drop a zone group; its zones stay.',
    action: 'zones.write',
    writes: true,
  },
  {
    name: 'save_alert',
    does: 'Make an alert, or replace one whole: units, a trigger, filters, timing, a level and actions; speed bounds are in your speed unit and sensor thresholds in the sensor’s own unit.',
    action: 'alerts.write',
    writes: true,
  },
  {
    name: 'delete_alert',
    does: 'Drop an alert; its firings stay and the actions they still owe are cancelled.',
    action: 'alerts.write',
    writes: true,
  },
  {
    name: 'test_alert',
    does: 'What an alert, saved or not, would have fired on one unit over its last days; nothing is written. Speed bounds are in your speed unit and sensor thresholds in the sensor’s own unit.',
    action: 'alerts.read',
    writes: false,
  },
  {
    name: 'update_settings',
    does: 'Change what the owner changes: name, zone and sharing.',
    action: 'settings.write',
    writes: true,
  },
];
