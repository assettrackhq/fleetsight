// What a sensor reading says in the signed-in person's units: the browser converts the number the
// server stores with the sensor's own unit text, through the contract's one helper.

import { convertSensorValue, type SensorKind } from '@routly/contract';
import { currentMeasurement, sensorUnit } from '@/format';

/// A sensor's raw value in the reader's chosen unit, with the unit text that goes beside it.
export const convertSensor = (raw: number, unit: string) =>
  convertSensorValue(raw, unit, currentMeasurement());

/// A reading's ready text, converted from its raw value when the unit changes; anything unknown or
/// already in the chosen unit keeps the server's text as it is.
export function sensorText(
  raw: number | null,
  unit: string,
  value: string,
  type?: SensorKind,
): string {
  if (raw === null) return value;
  const converted = convertSensor(raw, unit);
  if (converted.value === raw && converted.unit === unit) return value;
  const whole = type === 'system' || type === 'mileage' || Math.abs(converted.value) >= 100;
  const shown = whole ? Math.round(converted.value) : Math.round(converted.value * 10) / 10;
  return `${shown}${converted.unit === '°' ? '°' : converted.unit ? ` ${converted.unit}` : ''}`;
}

/// A preview point's value text, which carries its own number while it is one.
export const previewSensorText = (
  raw: number | string | null,
  unit: string,
  text: string,
  type?: SensorKind,
) => (typeof raw === 'number' ? sensorText(raw, unit, text, type) : text);

/// A reading's unit as the person reads it, for pickers that name what a lane would chart.
export const readingUnit = sensorUnit;
