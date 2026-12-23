// A unit's trip detection over the demo's fixtures: checked by the contract's patch, as the server
// checks it, so an out-of-range value is refused on screen as it would be against a server.

import { type TripNumber, type TripSettings, tripPatch, type Unit } from '@routly/contract';
import { TRIP_DETECTION, TRIP_RANGES } from '@routly/contract/plain';
import { TRIP_DEFAULTS } from '../fixtures/units.js';

/** Applies the patch to the unit, or answers the refusal. */
export function patchTrip(u: Unit, raw: unknown): Response | null {
  const parsed = tripPatch.safeParse(raw);
  if (!parsed.success) {
    const key = String(parsed.error.issues[0]?.path[0]);
    const range = TRIP_RANGES[key as TripNumber];
    const error = range
      ? `trip.${key} is a ${range.whole ? 'whole ' : ''}number from ${range.min} to ${range.max}`
      : `trip.${key} is one of ${TRIP_DETECTION.join(', ')}`;
    return new Response(JSON.stringify({ error }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
  const own = new Set(u.trip.own);
  const settings: Record<string, unknown> = { ...u.trip.settings };
  for (const [key, value] of Object.entries(parsed.data)) {
    if (value === undefined) continue;
    if (value === null) own.delete(key as keyof TripSettings);
    else own.add(key as keyof TripSettings);
    settings[key] = value ?? TRIP_DEFAULTS[key as keyof TripSettings];
  }
  if (!u.trip.ignitionSensor) settings.detection = 'speed';
  u.trip = { ...u.trip, settings: settings as TripSettings, own: [...own] };
  return null;
}
