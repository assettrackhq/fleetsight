import { EVENT_TYPES } from '@routly/contract/plain';
import type { CardStatus, Event, EventRow } from '@/api';

import { back, HOUR, MIN, pick } from './time.js';
import { STREETS, units } from './units.js';

export const TYPES: string[] = [...EVENT_TYPES];

export const STATES: CardStatus[] = [
  'new',
  'new',
  'new',
  'in_review',
  'in_review',
  'action_needed',
  'done',
  'done',
];

/**
 * Every other event happens ten minutes into one of its day's trips (see `tripsFor` in query.ts:
 * the day's trips start at 06:30Z, three hours apart), so a card has a trip to show; the rest are parked.
 */
function onTrip(i: number): string | null {
  if (i % 2) return null;
  const day = back(i * 3 * HOUR + 40 * MIN).slice(0, 10);
  const t = Date.parse(`${day}T06:30:00Z`) + (i % 3) * 3 * HOUR + 10 * MIN;
  return t < Date.now() ? new Date(t).toISOString() : null;
}

export const events: EventRow[] = Array.from({ length: 90 }, (_, i) => {
  const u = pick(units, i + 1);
  const type = pick(TYPES, i * 3);
  const status = pick(STATES, i);
  const at = onTrip(i) ?? back(i * 3 * HOUR + 40 * MIN);
  const event: Event = {
    id: `e${i + 1}`,
    ident: u.ident,
    vehicleId: u.id,
    type,
    severity: (i % 5) + 1,
    confidence: 0.6 + (i % 4) * 0.1,
    occurredAt: at,
    receivedAt: new Date(Date.parse(at) + MIN).toISOString(),
    position: {
      latitude: 25.76 + (i % 9) * 0.013,
      longitude: -80.3 + (i % 7) * 0.015,
      speed: type === 'overspeed' ? 96 : 30 + (i % 5) * 9,
    },
    address: pick(STREETS, i),
    channel: (i % 2) + 1,
    alarmNo: `A${4000 + i}`,
    source: 'jt1078_alarm',
    detail: { threshold: '0.6 g', peak: `${(0.6 + (i % 5) * 0.1).toFixed(2)} g` },
    reviewStatus: status,
    reviewAt: status === 'new' ? null : back(i * 3 * HOUR),
    assigneeId: status === 'new' ? null : pick(['u1', 'u2', 'u3'], i),
    outcome: status === 'done' ? 'Spoke to the driver; nothing further.' : null,
    comments: i % 3,
    /// None, since the demo asks no weather service and may not put a name on made-up figures.
    weather: null,
  };
  return {
    event,
    vehicleName: u.name,
    vehiclePlate: u.plate,
    clipId: i % 4 === 3 ? null : `m${(i % 14) + 1}`,
    clipIds:
      i % 4 === 3
        ? []
        : i % 2
          ? [`m${(i % 14) + 1}`, `m${((i + 3) % 14) + 1}`]
          : [`m${(i % 14) + 1}`],
  };
});

let fresh = 0;

/**
 * An alarm that has just come in from a unit on the road, at the spot the unit stands on now. The
 * demo's stream calls it on a timer, so the inbox and the map keep filling while a screen is open.
 */
export function freshEvent(now: number): EventRow | null {
  const onRoad = units.filter((u) => u.status === 'moving');
  if (onRoad.length === 0) return null;
  fresh += 1;
  const u = pick(onRoad, fresh * 7);
  const type = pick(TYPES, fresh * 5);
  const at = new Date(now).toISOString();
  const clip = `m${(fresh % 14) + 1}`;
  const row: EventRow = {
    event: {
      id: `e${events.length + 1}`,
      ident: u.ident,
      vehicleId: u.id,
      type,
      severity: (fresh % 5) + 1,
      confidence: 0.7 + (fresh % 3) * 0.1,
      occurredAt: at,
      receivedAt: at,
      position: {
        latitude: u.position.latitude,
        longitude: u.position.longitude,
        speed: u.position.speed,
      },
      address: pick(STREETS, fresh),
      channel: 1,
      alarmNo: `A${9000 + fresh}`,
      source: 'jt1078_alarm',
      detail: { threshold: '0.6 g', peak: `${(0.6 + (fresh % 5) * 0.1).toFixed(2)} g` },
      reviewStatus: 'new',
      reviewAt: null,
      assigneeId: null,
      outcome: null,
      comments: 0,
      weather: null,
    },
    vehicleName: u.name,
    vehiclePlate: u.plate,
    clipId: clip,
    clipIds: [clip],
  };
  events.unshift(row);
  u.openEvents += 1;
  return row;
}
