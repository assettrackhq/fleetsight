import type { z } from 'zod';
import { FIELDS, SOURCES } from '../domain/dashboards/index.js';
import type { Caller } from './caller.js';
import type { Answer } from './wire.js';

/// Only the keys asked for, and only ones the row actually has: a `fields` naming nothing real
/// would otherwise answer a page of empty objects, which looks like an empty fleet.
export function pick(row: object, fields?: string[]): Record<string, unknown> {
  const all = Object.entries(row);
  const kept = (fields ?? []).filter((field) => Object.hasOwn(row, field));
  if (kept.length === 0) return Object.fromEntries(all);
  const values = Object.fromEntries(all);
  return Object.fromEntries(kept.map((field) => [field, values[field]]));
}

export const SHAPES = {
  unit: {
    about: 'One vehicle as the board draws it.',
    fields: {
      id: 'The id every other tool takes.',
      name: 'What the fleet calls it.',
      plate: 'Registration plate.',
      status: 'moving, idle, stopped or offline. Ten quiet minutes is offline.',
      stateMs: 'How long it has been in that state, in milliseconds.',
      position:
        'The last fix: latitude and longitude in degrees, speed in km/h, direction in degrees, satellites in view.',
      distanceTodayKm: "Driven since midnight in the install's time zone.",
      dataMonthBytes: "The camera SIM's bytes this month.",
      dataTotalBytes: 'The same since the unit was installed.',
      openEvents: 'Cards on this unit nobody has closed.',
      lastSeenAt: 'When the last batch arrived.',
      fix: 'Whether the last message had a satellite fix.',
      cameraHealth: 'The camera: working, attention or no_data, with its reasons worst first.',
      zones: 'The zones its last position is inside, by name: id, name and colour.',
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
      'What a report spec may name: each source and its fields, as `key (Label, kind)`. A dimension groups, a measure aggregates, an attr only shows.',
    fields: Object.fromEntries(
      SOURCES.map((source) => [
        source,
        FIELDS[source]?.map((field) => `${field.key} (${field.label}, ${field.kind})`) ?? [],
      ]),
    ),
  },
} as const;

/**
 * What a tool does, handed the caller as well as the call: a write has to name who did it, and the
 * reads ignore the second argument. A caller and not a request, because the next transport is a
 * person at a terminal through `fleetsight mcp`, which has no request to read.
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
  run: Handler;
}

export const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const WRITE = { readOnlyHint: false, openWorldHint: false } as const;
