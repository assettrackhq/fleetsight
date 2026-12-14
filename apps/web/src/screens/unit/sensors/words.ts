// What a sensor type and a preset are called in the console; the contract names them by key only.

import type { SensorKind } from '@fleetsight-core/contract';
import { m } from '@/paraglide/messages.js';

export const TYPE_WORD: Record<SensorKind, () => string> = {
  ignition: m.common_term_ignition,
  mileage: m.unit_select_sensor_mileage,
  engineHours: m.common_term_engine_hours,
  fuelLevel: m.unit_select_sensor_fuel_level,
  fuelRate: m.unit_select_sensor_fuel_rate,
  fuelUsed: m.unit_select_sensor_fuel_used,
  driver: m.unit_select_sensor_driver,
  privateUse: m.unit_select_sensor_private_use,
  storage: m.unit_select_sensor_storage,
  lensCovered: m.unit_select_sensor_lens_covered,
  counter: m.unit_select_sensor_counter,
  custom: m.unit_select_sensor_custom,
  customDigital: m.unit_select_sensor_custom_digital,
  system: m.unit_select_sensor_system,
};

export type PresetKey = 'temperature' | 'door' | 'voltage' | 'loadWeight' | 'rpm' | 'seatbelt';

export const PRESET_NAME: Record<PresetKey, () => string> = {
  temperature: m.unit_select_preset_temperature,
  door: m.unit_select_preset_door,
  voltage: m.unit_select_preset_voltage,
  loadWeight: m.unit_select_preset_load_weight,
  rpm: m.unit_select_preset_rpm,
  seatbelt: m.unit_select_preset_seatbelt,
};
