import { describe, expect, it } from 'vitest';
import { measurement } from './measurement.js';
import {
  convertSensorValue,
  fromDistance,
  fromSpeed,
  fromTemperature,
  fromVolume,
  KM_PER_MILE,
  LITRES_PER_GALLON,
  MEASUREMENT_CHOICES,
  type Measurement,
  measurementOf,
  PLAIN_MEASUREMENT,
  readMeasurementField,
  roundConverted,
  sensorQuantity,
  toDistance,
  toSpeed,
  toTemperature,
  toVolume,
  UNIT_TEXT,
} from './plain/measurement.js';

const IMPERIAL: Measurement = {
  speed: 'mph',
  distance: 'mi',
  volume: 'gal',
  temperature: 'f',
};

describe('measurement', () => {
  it('starts metric and reads a stored value field by field with its default', () => {
    expect(PLAIN_MEASUREMENT).toEqual({
      speed: 'kmh',
      distance: 'km',
      volume: 'l',
      temperature: 'c',
    });
    expect(measurementOf(null)).toEqual(PLAIN_MEASUREMENT);
    expect(measurementOf({ speed: 'mph', volume: 'gal' })).toEqual({
      ...PLAIN_MEASUREMENT,
      speed: 'mph',
      volume: 'gal',
    });
    expect(measurementOf({ speed: 'warp', distance: 'mi' })).toEqual({
      ...PLAIN_MEASUREMENT,
      distance: 'mi',
    });
    for (const key of Object.keys(PLAIN_MEASUREMENT) as (keyof Measurement)[]) {
      for (const probe of [...MEASUREMENT_CHOICES[key], 'nope', 1, null, undefined]) {
        expect(readMeasurementField(key, probe) !== undefined).toBe(
          measurement.shape[key].safeParse(probe).success,
        );
      }
    }
  });

  it('converts speed and distance with the exact constants and back', () => {
    expect(KM_PER_MILE).toBe(1.609344);
    expect(LITRES_PER_GALLON).toBe(3.785411784);
    expect(toSpeed(100, 'kmh')).toBe(100);
    expect(toSpeed(KM_PER_MILE, 'mph')).toBe(1);
    expect(fromSpeed(1, 'mph')).toBe(KM_PER_MILE);
    expect(toDistance(2 * KM_PER_MILE, 'mi')).toBe(2);
    expect(fromDistance(2, 'mi')).toBe(2 * KM_PER_MILE);
    expect(toVolume(2 * LITRES_PER_GALLON, 'gal')).toBe(2);
    expect(fromVolume(2, 'gal')).toBe(2 * LITRES_PER_GALLON);
    expect(toTemperature(0, 'c')).toBe(0);
    expect(toTemperature(0, 'f')).toBe(32);
    expect(toTemperature(100, 'f')).toBe(212);
    expect(fromTemperature(212, 'f')).toBeCloseTo(100, 10);
    expect(UNIT_TEXT).toEqual({
      speed: { kmh: 'km/h', mph: 'mph' },
      distance: { km: 'km', mi: 'mi' },
      volume: { l: 'L', gal: 'gal' },
      temperature: { c: '°C', f: '°F' },
    });
  });

  it('rounds a converted figure to at most two decimals and leaves an unconverted one alone', () => {
    expect(roundConverted(37.1 / KM_PER_MILE, true)).toBe(23.05);
    expect(roundConverted(68 / KM_PER_MILE, true)).toBe(42.25);
    expect(roundConverted(37.1, false)).toBe(37.1);
    expect(roundConverted(-0.001, true)).toBe(0);
  });

  it('converts a sensor reading and its unit text, leaving unknown or chosen units untouched', () => {
    const mph = convertSensorValue(88.51392, 'km/h', IMPERIAL);
    expect(mph.unit).toBe('mph');
    expect(mph.value).toBeCloseTo(55, 10);
    expect(convertSensorValue(100, 'km/h', PLAIN_MEASUREMENT)).toEqual({
      value: 100,
      unit: 'km/h',
    });
    expect(convertSensorValue(100, 'KM/H', PLAIN_MEASUREMENT)).toEqual({
      value: 100,
      unit: 'KM/H',
    });
    expect(convertSensorValue(32, '°F', PLAIN_MEASUREMENT)).toEqual({ value: 0, unit: '°C' });
    expect(convertSensorValue(0, '°C', IMPERIAL)).toEqual({ value: 32, unit: '°F' });
    expect(convertSensorValue(3.785411784, 'l/h', IMPERIAL)).toEqual({
      value: 1,
      unit: 'gal/h',
    });
    expect(convertSensorValue(2, 'gal/h', PLAIN_MEASUREMENT)).toEqual({
      value: 2 * LITRES_PER_GALLON,
      unit: 'L/h',
    });
    for (const unit of ['V', 'm', 'C', 'F', 'rpm', '', '  ']) {
      expect(convertSensorValue(7, unit, IMPERIAL)).toEqual({ value: 7, unit });
    }
    expect(sensorQuantity('m')).toBeNull();
    expect(sensorQuantity('C')).toBeNull();
    expect(sensorQuantity('°C')).toBe('temperature');
    expect(sensorQuantity('gal/h')).toBe('flow');
  });

  it('normalises odd spacing and does not resolve inherited property names', () => {
    expect(convertSensorValue(100, 'km  /  h', IMPERIAL).unit).toBe('mph');
    expect(convertSensorValue(100, 'km  /  h', IMPERIAL).value).toBeCloseTo(100 / KM_PER_MILE, 10);
    expect(convertSensorValue(0, '°  C', IMPERIAL)).toEqual({ value: 32, unit: '°F' });
    for (const unit of ['constructor', 'toString', '__proto__']) {
      expect(convertSensorValue(7, unit, IMPERIAL)).toEqual({ value: 7, unit });
      expect(sensorQuantity(unit)).toBeNull();
    }
    const spaces = ' '.repeat(100_000);
    expect(convertSensorValue(7, spaces, IMPERIAL)).toEqual({ value: 7, unit: spaces });
  });
});
