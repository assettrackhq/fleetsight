// How a unit is drawn. No zod in here: the list of units names its vehicles from these.

/// The vehicle a unit is drawn as on the map, one of Kenney's Car Kit (CC0). Stored; a unit
/// nobody has set is a van. The first four keep their names from before the kit.
export const UNIT_ICONS = [
  'van',
  'car',
  'pickup',
  'truck',
  'flatbed',
  'pickup-flat',
  'hatchback',
  'sports',
  'suv',
  'suv-luxury',
  'taxi',
  'police',
  'ambulance',
  'firetruck',
  'garbage-truck',
  'race',
  'race-future',
  'tractor',
  'tractor-police',
  'loader',
] as const;
export type UnitIcon = (typeof UNIT_ICONS)[number];

/// The paint a unit's vehicle is drawn in. Stored; a unit nobody has set is blue.
export const UNIT_COLORS = [
  'white',
  'silver',
  'black',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'navy',
  'purple',
  'brown',
] as const;
export type UnitColor = (typeof UNIT_COLORS)[number];
