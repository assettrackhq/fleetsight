import {
  CARD_MOST_ROWS,
  GRID_COLUMNS,
  SCREEN_RANGES,
  SHOW_OF_CARD,
  VIEW_KINDS,
} from '@routly/contract';
import type { z } from 'zod';
import { FIELDS, SOURCES } from '../domain/dashboards/index.js';
import type { Caller } from './caller.js';
import type { Answer } from './wire.js';

/// Only the keys asked for, and only ones the row actually has: a `fields` naming nothing real
/// would otherwise answer a page of empty objects, which looks like an empty fleet.
export function pick(row: object, fields?: string[]): Record<string, unknown> {
  if (!fields?.length) return { ...row };
  const out: Record<string, unknown> = {};
  let kept = false;
  for (const field of fields) {
    const parts = field.split('.');
    let value: unknown = row;
    let has = true;
    for (const part of parts) {
      if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part)) {
        has = false;
        break;
      }
      value = (value as Record<string, unknown>)[part];
    }
    if (!has) continue;
    let dest = out;
    for (const part of parts.slice(0, -1)) {
      const next = dest[part];
      if (next === null || typeof next !== 'object' || Array.isArray(next)) {
        dest[part] = {};
      }
      dest = dest[part] as Record<string, unknown>;
    }
    dest[parts[parts.length - 1]!] = value;
    kept = true;
  }
  return kept ? out : { ...row };
}

export const SHAPES = {
  unit: {
    about: 'One vehicle as the board draws it.',
    fields: {
      id: 'The id every other tool takes.',
      name: 'What the fleet calls it.',
      plate: 'Registration plate.',
      vin: 'The vehicle identification number; empty until somebody types it.',
      ident: 'The terminal id the camera authenticates with; one per vehicle.',
      model: 'What the fleet calls the model.',
      icon: 'The symbol the map draws it as.',
      color: 'The paint the map draws it in.',
      status: 'moving, idle, stopped or offline. Ten quiet minutes is offline.',
      stateMs: 'How long it has been in that state, in milliseconds.',
      position:
        'The last fix: latitude and longitude in degrees, speed in your speed unit, direction in degrees, satellites in view.',
      odometer:
        "The odometer shown, in your distance unit: the Mileage sensor's reading when it has one, else what the unit stored.",
      acc: 'Whether the ignition was on in the last message.',
      address: 'The street address of the last fix, or null while it has not been looked up.',
      lastSeenAt: 'When the last batch arrived.',
      lastActiveAt: 'The last traffic of any kind from the camera, heartbeats included.',
      connected: "Whether the camera's session to the gateway is open now.",
      protocol: 'What the device speaks, from its first session; null until it connects.',
      expectedProtocol: 'What the unit was added as; null when added without one.',
      fix: 'Whether the last message had a satellite fix.',
      distanceToday: "Driven since midnight in your distance unit, in the install's time zone.",
      engineHours: 'Hours with the ignition on, over everything kept.',
      dataMonthBytes: "The camera SIM's bytes this month.",
      dataTotalBytes: 'The same since the unit was installed.',
      openEvents: 'Cards on this unit nobody has closed.',
      channels: 'Every camera channel: its name and whether it may be used.',
      trip: 'The trip settings it uses, the keys it set itself, and whether it has an Ignition sensor; `moving` is in your speed unit and `least` in your distance unit.',
      cameraChannels: 'How many camera channels it has; null means no camera.',
      cameraSd: 'The SD card state: ok, missing, failing or unknown.',
      cameraObstructed: 'Whether the camera says the lens is covered.',
      cameraLostChannels:
        'The channels, 1-based, whose video signal the camera last reported lost.',
      cameraLastClipAt: 'When the camera last saved a clip to its card.',
      cameraHealthAt: 'When the newest health notice was taken.',
      cameraSdSince: 'When the card entered its current state.',
      cameraObstructedSince: 'When the lens entered its current state, covered or clear.',
      cameraLostSince: 'Per lost channel, by its 1-based number: when it was first reported lost.',
      cameraHealth: 'The camera: working, attention or no_data, with its reasons worst first.',
      zones: 'The zones its last position is inside, by name: id, name and colour.',
      createdAt: 'When the unit was added to the install.',
    },
  },
  event: {
    about:
      'One card on the board. `event` holds the row; the rest is what the board shows beside it.',
    fields: {
      'event.id': 'The card id review_event and request_footage take.',
      'event.type':
        "The catalog's types (harsh_brake, fatigue, overspeed and the rest), or any other a camera sends.",
      'event.severity': 'Higher is worse.',
      'event.occurredAt': 'When it happened, which is what the window filters on.',
      'event.position': 'Latitude, longitude and speed in your speed unit.',
      'event.reviewStatus': 'new, in_review, action_needed or done.',
      'event.assigneeId': 'The user looking at it, or null.',
      'event.outcome': 'What the reviewer wrote, or null.',
      'event.comments': 'How many comments it has.',
      vehicleName: 'The unit it happened on.',
      vehiclePlate: "That unit's plate.",
      clipId: 'The clip to share, or null when there is no footage.',
    },
  },
  report: {
    about:
      'What a report spec may name: each source and its fields, as `key (Label, kind)`. A dimension groups, a measure aggregates, an attr only shows. Field ids stay as they are; filter values on fields whose name ends Km or Kmh are in your distance or speed unit, and report columns carry the unit in the header.',
    fields: Object.fromEntries(
      SOURCES.map((source) => [
        source,
        FIELDS[source]?.map((field) => `${field.key} (${field.label}, ${field.kind})`) ?? [],
      ]),
    ),
  },
  dashboard: {
    about:
      "The definition the dashboard routes and the `save_dashboard` and `update_dashboard` tools take: `parameters` and either `cards` or the `widgets` shorthand. A report card's `config.widget.query` is a report spec, whose sources and fields `describe_schema({ of: 'report' })` lists.",
    fields: {
      parameters: `The bar over the screen: from, to, range (${SCREEN_RANGES.join(', ')}), unitIds, groupIds, groupBy, compare, compareFrom, compareTo.`,
      cards: `The cards on the screen; one of cards or widgets is required. Each sits on a ${GRID_COLUMNS}-column, ${CARD_MOST_ROWS}-row grid.`,
      'cards[].key': 'A unique id for the card on its screen.',
      'cards[].x': `0 to ${GRID_COLUMNS - 1}; optional. A run reads an absent x as 0; the console puts a card without both integer x and y in its first free spot.`,
      'cards[].y': '0 or more; optional. Placed the same way as x.',
      'cards[].w': `1 to ${GRID_COLUMNS}.`,
      'cards[].h': `1 to ${CARD_MOST_ROWS}.`,
      'cards[].config.data': 'info, events, tasks, sensors, video, report or note.',
      'cards[].config.show': `How the card draws: one of ${SHOW_OF_CARD.join(', ')}.`,
      'cards[].config.fields': 'Required. Picked fields in the order shown; empty shows them all.',
      'cards[].config.only': 'Required. Per narrowing, the values kept; empty keeps all.',
      'cards[].config.widget.query':
        "A report spec for a report or chart card's question; a card without one is kept but not answered. A legacy widgets entry needs one unless its view is text.",
      'cards[].config.reportId':
        'A saved report template shown as a table; only a report card, and it wins over `widget`.',
      widgets:
        'Shorthand: report widgets read as cards, each { layout {x,y,w,h}, view {kind, field?, text?}, query? }. A text view may go without query.',
      'widgets[].layout': `x 0 to ${GRID_COLUMNS - 1}, y 0 or more, w 1 to ${GRID_COLUMNS}, h 1 to ${CARD_MOST_ROWS}.`,
      'widgets[].view.kind': `One of ${VIEW_KINDS.join(', ')}.`,
      'widgets[].query': 'A report spec; required unless the view is text.',
    },
  },
} as const;

type DriverIds = { driverIds: Set<string>; groupIds: Set<string> };

function omitDriverIds(input: Record<string, unknown>, _groupIds: Set<string>) {
  const out = Object.fromEntries(
    Object.entries(input).filter(([key]) => !['driverIds', 'driverGroupIds'].includes(key)),
  );
  if (out.units && typeof out.units === 'object') {
    const units = { ...(out.units as Record<string, unknown>) };
    delete units.driverIds;
    delete units.driverGroupIds;
    out.units = units;
  }
  return out;
}

/// Personal selectors are not MCP's to disclose. Saved reports keep portable IDs; selected unit
/// IDs stay visible as always. A key may not turn an omission into a fleet-wide report.
export function privateReportView(
  result: Record<string, unknown> | undefined,
  key: boolean,
  driverIds: DriverIds,
): Record<string, unknown> {
  if (key && (result?.driverIds as string[] | undefined)?.length)
    return { error: 'Driver-scoped reports need a console user holding drivers.read.' };
  return !result || key
    ? (result ?? {})
    : withDriverIds(result, driverIds.driverIds, driverIds.groupIds);
}

export function reportCallerPolicy(key: boolean, role: 'owner' | 'operator' | 'viewer'): boolean {
  return key || role === 'viewer';
}

/// Alert reads omit personal driver selectors, while keeping the existing address redaction for
/// unit rows that were not part of a key's partial projection.
export function withDriverIds(
  answer: Record<string, unknown>,
  driverIds: Set<string>,
  groupIds: Set<string>,
): Record<string, unknown> {
  const redacted = omitDriverIds(answer, groupIds);
  if (redacted.address && !driverIds.has(redacted.unitId as string)) redacted.address = null;
  return redacted;
}

/**
 * What a tool does, handed the caller as well as the call: a write has to name who did it, and the
 * reads ignore the second argument. A caller and not a request, because the next transport is a
 * person at a terminal through `routly mcp`, which has no request to read.
 */
type Handler = (input: Record<string, unknown>, caller: Caller) => Answer | Promise<Answer>;

/// A tool's label and what it does to the fleet, which a client needs before it decides whether to
/// ask the person first. Every read here is honest about being a read.
export interface ToolShape {
  title: string;
  input: z.ZodRawShape;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  /// True when the write always reaches a process-wide (`ALL`) turn of its own: it takes that lane
  /// before its transaction opens, sparing the rollback that finding it out inside would cost.
  processLane?: boolean;
  run: Handler;
}

export const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const WRITE = { readOnlyHint: false, openWorldHint: false } as const;
