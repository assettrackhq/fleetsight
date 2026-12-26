// Drafts and exact diffs for the unit settings screen. A PATCH carries only fields the person
// changed; a cleared trip value travels as null so the install default applies again.
import type { TripPatch, TripSettings, Unit, UnitPatch, UnitTrip, VehicleRow } from '@/api/schema';
import { PROTOCOL_NAMES, UNIT_PROTOCOLS, type UnitProtocol } from '@/units/drafts';

export interface GeneralDraft {
  name: string;
  plate: string;
  vin: string;
  icon: Unit['icon'];
  color: Unit['color'];
  model: string;
  ident: string;
  protocol: UnitProtocol | null;
}

export type TripNumberKey = Exclude<keyof TripSettings, 'detection'>;
export type TripDetectionDraft = TripSettings['detection'] | null;

export interface TripDraft {
  detection: TripDetectionDraft;
  values: Record<TripNumberKey, string>;
}

export const TRIP_NUMBER_FIELDS: { key: TripNumberKey; label: string }[] = [
  { key: 'movingKmh', label: 'Moving speed (km/h)' },
  { key: 'stillSeconds', label: 'Still seconds' },
  { key: 'minMovingSeconds', label: 'Min moving seconds' },
  { key: 'shortestSeconds', label: 'Shortest trip seconds' },
  { key: 'leastKm', label: 'Least distance (km)' },
  { key: 'idleShortestSeconds', label: 'Idle shortest seconds' },
  { key: 'gapMinutes', label: 'Gap minutes' },
];

export const UNIT_SETTING = 'Unit setting';
export const INSTALL_DEFAULT = 'Install default';

const protocolDraftOf = (unit: Pick<Unit, 'expectedProtocol'>): UnitProtocol | null =>
  UNIT_PROTOCOLS.includes(unit.expectedProtocol as UnitProtocol)
    ? (unit.expectedProtocol as UnitProtocol)
    : null;

export const protocolName = (value: string): string =>
  value in PROTOCOL_NAMES
    ? PROTOCOL_NAMES[value as UnitProtocol]
    : `${value.charAt(0).toUpperCase()}${value.slice(1)}`;

export const protocolText = (value: string | null, missing: string): string =>
  value === null ? missing : protocolName(value);

export const unitIconLabel = (value: Unit['icon']): string =>
  `${value.replace(/-/g, ' ').charAt(0).toUpperCase()}${value.replace(/-/g, ' ').slice(1)}`;

export const unitColorLabel = (value: Unit['color']): string =>
  `${value.charAt(0).toUpperCase()}${value.slice(1)}`;

export const detectionLabel = (value: TripDetectionDraft): string =>
  value === null ? INSTALL_DEFAULT : value === 'ignition' ? 'Ignition and speed' : 'Speed only';

export const tripProvenance = (unit: Unit, key: keyof TripSettings): string =>
  unit.trip.own.includes(key) ? UNIT_SETTING : INSTALL_DEFAULT;

export const generalDraft = (unit: Unit): GeneralDraft => ({
  name: unit.name,
  plate: unit.plate ?? '',
  vin: unit.vin ?? '',
  icon: unit.icon,
  color: unit.color,
  model: unit.model ?? '',
  ident: unit.ident,
  protocol: protocolDraftOf(unit),
});

export const tripDraft = (unit: Unit): TripDraft => {
  const values = {} as Record<TripNumberKey, string>;
  for (const { key } of TRIP_NUMBER_FIELDS) values[key] = String(unit.trip.settings[key]);
  return { detection: unit.trip.settings.detection, values };
};

/** Only top-level keys the draft actually changed; unchanged fields never travel. */
export function generalPatch(base: Unit, draft: GeneralDraft): UnitPatch {
  const patch: UnitPatch = {};
  const name = draft.name.trim();
  const plate = draft.plate.trim();
  const vin = draft.vin.trim();
  const model = draft.model.trim();
  const ident = draft.ident.trim();
  if (name !== base.name) patch.name = name;
  if (plate !== (base.plate ?? '')) patch.plate = plate;
  if (vin !== (base.vin ?? '')) patch.vin = vin;
  if (model !== (base.model ?? '')) patch.model = model;
  if (ident !== base.ident) patch.ident = ident;
  if (draft.icon !== base.icon) patch.icon = draft.icon;
  if (draft.color !== base.color) patch.color = draft.color;
  const protocol = protocolDraftOf(base);
  if (draft.protocol !== protocol && draft.protocol !== null) patch.protocol = draft.protocol;
  return patch;
}

export const generalDirty = (base: Unit, draft: GeneralDraft): boolean =>
  Object.keys(generalPatch(base, draft)).length > 0;

/** A non-empty unparseable number is a local refusal; the server owns range checks. */
export function tripPatch(base: Unit, draft: TripDraft): { trip: TripPatch; error: string | null } {
  const patch: TripPatch = {};
  if (base.trip.ignitionSensor && draft.detection !== base.trip.settings.detection) {
    patch.detection = draft.detection;
  }
  for (const { key, label } of TRIP_NUMBER_FIELDS) {
    const raw = draft.values[key].trim();
    if (raw === '') {
      patch[key] = null;
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      return { trip: {}, error: `${label} must be a number.` };
    }
    if (value !== base.trip.settings[key]) patch[key] = value;
  }
  return { trip: patch, error: null };
}

export function unitPatchBody(
  base: Unit,
  general: GeneralDraft,
  trip: TripDraft,
): { body: UnitPatch; error: string | null } {
  const generalChanged = generalPatch(base, general);
  const tripChanged = tripPatch(base, trip);
  if (tripChanged.error) return { body: {}, error: tripChanged.error };
  const body: UnitPatch = { ...generalChanged };
  if (Object.keys(tripChanged.trip).length > 0) body.trip = tripChanged.trip;
  return { body, error: null };
}

export const tripDirty = (base: Unit, draft: TripDraft): boolean => {
  if (base.trip.ignitionSensor && draft.detection !== base.trip.settings.detection) return true;
  for (const { key } of TRIP_NUMBER_FIELDS) {
    const raw = draft.values[key].trim();
    if (raw === '') return true;
    const value = Number(raw);
    if (!Number.isFinite(value) || value !== base.trip.settings[key]) return true;
  }
  return false;
};

export const settingsDirty = (base: Unit, general: GeneralDraft, trip: TripDraft): boolean =>
  generalDirty(base, general) || tripDirty(base, trip);

/** The rows the PATCH accepts become the unit; the trip is updated from the same patch. */
export function applyUnitAnswer(unit: Unit, answer: VehicleRow, trip: TripPatch): Unit {
  return {
    ...unit,
    ...answer,
    position: { ...answer.position, satellites: unit.position.satellites },
    trip: applyTripPatch(unit.trip, trip),
  };
}

/**
 * Apply the accepted patch before the full unit read returns. A cleared key drops its own mark;
 * its displayed value catches up with the install default when the fresh unit read lands.
 */
export function applyTripPatch(held: UnitTrip, patch: TripPatch): UnitTrip {
  const settings = { ...held.settings };
  const own = new Set<keyof TripSettings>(held.own);
  if ('detection' in patch) {
    if (patch.detection === null) own.delete('detection');
    else if (patch.detection !== undefined) {
      settings.detection = patch.detection;
      own.add('detection');
    }
  }
  for (const { key } of TRIP_NUMBER_FIELDS) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (value === null) own.delete(key);
    else if (value !== undefined) {
      settings[key] = value;
      own.add(key);
    }
  }
  const order: (keyof TripSettings)[] = ['detection', ...TRIP_NUMBER_FIELDS.map(({ key }) => key)];
  return { ...held, settings, own: order.filter((key) => own.has(key)) };
}
