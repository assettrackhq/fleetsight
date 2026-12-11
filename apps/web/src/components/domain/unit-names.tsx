// The vehicle a unit is drawn as on the map, and the paint it wears, by name.

import type { UnitColor, UnitIcon } from '@/api';
import { m } from '@/paraglide/messages.js';

export const ICON_NAME: Record<UnitIcon, () => string> = {
  van: m.common_term_van,
  car: m.common_term_car,
  pickup: m.common_term_pickup,
  truck: m.common_term_truck,
  flatbed: m.settings_term_vehicle_flatbed,
  'pickup-flat': m.settings_term_vehicle_pickup_flat,
  hatchback: m.settings_term_vehicle_hatchback,
  sports: m.settings_term_vehicle_sports,
  suv: m.settings_term_vehicle_suv,
  'suv-luxury': m.settings_term_vehicle_suv_luxury,
  taxi: m.settings_term_vehicle_taxi,
  police: m.settings_term_vehicle_police,
  ambulance: m.settings_term_vehicle_ambulance,
  firetruck: m.settings_term_vehicle_firetruck,
  'garbage-truck': m.settings_term_vehicle_garbage_truck,
  race: m.settings_term_vehicle_race,
  'race-future': m.settings_term_vehicle_race_future,
  tractor: m.settings_term_vehicle_tractor,
  'tractor-police': m.settings_term_vehicle_tractor_police,
  loader: m.settings_term_vehicle_loader,
};

export const COLOR_NAME: Record<UnitColor, () => string> = {
  white: m.settings_term_paint_white,
  silver: m.settings_term_paint_silver,
  black: m.settings_term_paint_black,
  red: m.settings_term_paint_red,
  orange: m.settings_term_paint_orange,
  yellow: m.settings_term_paint_yellow,
  green: m.settings_term_paint_green,
  teal: m.settings_term_paint_teal,
  blue: m.settings_term_paint_blue,
  navy: m.settings_term_paint_navy,
  purple: m.settings_term_paint_purple,
  brown: m.settings_term_paint_brown,
};
