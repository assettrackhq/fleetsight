// Domain answers converted to the owner's units: metric suffixes dropped from names, values moved
// to the owner's units, and sensor readings converted with the contract's own helper.
import {
  convertSensorValue,
  type Measurement,
  roundConverted,
  sensorQuantity,
  shownShape,
  toDistance,
  toSpeed,
} from '@routly/contract';
import { isObject, note, type Seen } from './measure.js';

export function unitOut(unit: unknown, measurement: Measurement, seen: Seen): unknown {
  if (!isObject(unit)) return unit;
  const out = { ...unit };
  if (isObject(out.position)) {
    const position = { ...out.position };
    if (typeof position.speed === 'number') {
      position.speed = roundConverted(
        toSpeed(position.speed, measurement.speed),
        measurement.speed !== 'kmh',
      );
      note(seen, 'speed');
    }
    out.position = position;
  }
  if (typeof out.odometerKm === 'number') {
    out.odometer = roundConverted(
      toDistance(out.odometerKm, measurement.distance),
      measurement.distance !== 'km',
    );
    delete out.odometerKm;
    note(seen, 'distance');
  }
  if (typeof out.distanceTodayKm === 'number') {
    out.distanceToday = roundConverted(
      toDistance(out.distanceTodayKm, measurement.distance),
      measurement.distance !== 'km',
    );
    delete out.distanceTodayKm;
    note(seen, 'distance');
  }
  if (isObject(out.trip)) {
    const trip = { ...out.trip };
    if (isObject(trip.settings)) {
      const settings = { ...trip.settings };
      if (typeof settings.movingKmh === 'number') {
        settings.moving = toSpeed(settings.movingKmh, measurement.speed);
        delete settings.movingKmh;
        note(seen, 'speed');
      }
      if (typeof settings.leastKm === 'number') {
        settings.least = toDistance(settings.leastKm, measurement.distance);
        delete settings.leastKm;
        note(seen, 'distance');
      }
      trip.settings = settings;
    }
    if (Array.isArray(trip.own)) {
      trip.own = trip.own.map((key) =>
        key === 'movingKmh' ? 'moving' : key === 'leastKm' ? 'least' : key,
      );
    }
    out.trip = trip;
  }
  return out;
}

export function eventCardOut(card: unknown, measurement: Measurement, seen: Seen): unknown {
  if (!isObject(card) || !isObject(card.event)) return card;
  const event = { ...card.event };
  if (isObject(event.position)) {
    const position = { ...event.position };
    if (typeof position.speed === 'number') {
      position.speed = roundConverted(
        toSpeed(position.speed, measurement.speed),
        measurement.speed !== 'kmh',
      );
      note(seen, 'speed');
    }
    event.position = position;
  }
  if (isObject(event.weather) && typeof event.weather.temperature === 'number') {
    const temperature = shownShape('celsius', event.weather.temperature, measurement);
    event.weather = { ...event.weather, temperature };
    note(seen, 'temperature');
  }
  return { ...card, event };
}

export function tripOut(trip: unknown, measurement: Measurement, seen: Seen): unknown {
  if (!isObject(trip)) return trip;
  const out = { ...trip };
  if (typeof out.distanceKm === 'number') {
    out.distance = roundConverted(
      toDistance(out.distanceKm, measurement.distance),
      measurement.distance !== 'km',
    );
    delete out.distanceKm;
    note(seen, 'distance');
  }
  if (typeof out.maxSpeedKmh === 'number') {
    out.maxSpeed = roundConverted(
      toSpeed(out.maxSpeedKmh, measurement.speed),
      measurement.speed !== 'kmh',
    );
    delete out.maxSpeedKmh;
    note(seen, 'speed');
  }
  if (typeof out.avgSpeedKmh === 'number') {
    out.avgSpeed = roundConverted(
      toSpeed(out.avgSpeedKmh, measurement.speed),
      measurement.speed !== 'kmh',
    );
    delete out.avgSpeedKmh;
    note(seen, 'speed');
  }
  return out;
}

function conditionOut(value: unknown, measurement: Measurement, seen: Seen): unknown {
  if (!isObject(value)) return value;
  const out = { ...value };
  if (out.kind === 'speed') {
    for (const key of ['above', 'below']) {
      if (typeof out[key] === 'number') {
        out[key] = toSpeed(out[key] as number, measurement.speed);
        note(seen, 'speed');
      }
    }
  }
  return out;
}

export function alertOut(value: unknown, measurement: Measurement, seen: Seen): unknown {
  if (!isObject(value)) return value;
  const out = { ...value };
  if (out.trigger !== undefined) out.trigger = conditionOut(out.trigger, measurement, seen);
  if (Array.isArray(out.filters)) {
    out.filters = out.filters.map((one) => conditionOut(one, measurement, seen));
  }
  return out;
}

function triggerOut(value: unknown, measurement: Measurement, seen: Seen): unknown {
  if (!isObject(value)) return value;
  const out = { ...value };
  if (typeof out.speed === 'number') {
    out.speed = roundConverted(toSpeed(out.speed, measurement.speed), measurement.speed !== 'kmh');
    note(seen, 'speed');
  }
  if (typeof out.maxSpeed === 'number') {
    out.maxSpeed = roundConverted(
      toSpeed(out.maxSpeed, measurement.speed),
      measurement.speed !== 'kmh',
    );
    note(seen, 'speed');
  }
  if (typeof out.distance === 'number') {
    out.distance = roundConverted(
      toDistance(out.distance, measurement.distance),
      measurement.distance !== 'km',
    );
    note(seen, 'distance');
  }
  return out;
}

export function firingOut(value: unknown, measurement: Measurement, seen: Seen): unknown {
  if (!isObject(value)) return value;
  return { ...value, trigger: triggerOut(value.trigger, measurement, seen) };
}

function sensorText(value: number, unit: string, type: unknown): string {
  const whole = type === 'system' || type === 'mileage' || Math.abs(value) >= 100;
  const n = whole ? Math.round(value) : Math.round(value * 10) / 10;
  return `${n}${unit === '°' ? '°' : unit ? ` ${unit}` : ''}`;
}

export function sensorOut(reading: unknown, measurement: Measurement, seen: Seen): unknown {
  if (!isObject(reading)) return reading;
  const out = { ...reading };
  if (typeof out.unit === 'string') {
    const quantity = sensorQuantity(out.unit);
    if (quantity) note(seen, quantity === 'flow' ? 'volume' : quantity);
    if (typeof out.raw === 'number') {
      const unit = out.unit;
      const converted = convertSensorValue(out.raw, unit, measurement);
      if (converted.unit !== unit) {
        const shown = roundConverted(converted.value, true);
        out.raw = shown;
        out.unit = converted.unit;
        out.value = sensorText(shown, converted.unit, out.type);
      }
    } else {
      const probe = convertSensorValue(0, out.unit, measurement);
      if (probe.unit !== out.unit) out.unit = probe.unit;
    }
  }
  return out;
}

export function auditOut(row: unknown, measurement: Measurement, seen: Seen): unknown {
  if (!isObject(row) || !isObject(row.detail)) return row;
  const detail = { ...row.detail };
  if (!isObject(detail.trip)) return row;
  const trip = { ...detail.trip };
  if ('movingKmh' in trip) {
    if (trip.movingKmh === null) trip.moving = null;
    else if (typeof trip.movingKmh === 'number') {
      trip.moving = toSpeed(trip.movingKmh, measurement.speed);
      note(seen, 'speed');
    }
    delete trip.movingKmh;
  }
  if ('leastKm' in trip) {
    if (trip.leastKm === null) trip.least = null;
    else if (typeof trip.leastKm === 'number') {
      trip.least = toDistance(trip.leastKm, measurement.distance);
      note(seen, 'distance');
    }
    delete trip.leastKm;
  }
  detail.trip = trip;
  return { ...row, detail };
}

export function seriesOut(value: unknown, measurement: Measurement, seen: Seen): unknown {
  if (!isObject(value)) return value;
  const originals = Array.isArray(value.sensors)
    ? (value.sensors as Record<string, unknown>[])
    : [];
  const unitsByKey = new Map<string, string>();
  for (const sensor of originals) {
    if (typeof sensor.key === 'string' && typeof sensor.unit === 'string') {
      unitsByKey.set(sensor.key, sensor.unit);
    }
  }
  const sensors = originals.map((sensor) => {
    if (typeof sensor.unit !== 'string') return sensor;
    const quantity = sensorQuantity(sensor.unit);
    if (quantity) note(seen, quantity === 'flow' ? 'volume' : quantity);
    const probe = convertSensorValue(0, sensor.unit, measurement);
    return probe.unit === sensor.unit ? sensor : { ...sensor, unit: probe.unit };
  });
  const points = Array.isArray(value.points)
    ? (value.points as unknown[]).map((point) => {
        if (!isObject(point) || !isObject(point.values)) return point;
        const values = Object.fromEntries(
          Object.entries(point.values).map(([key, cell]) => {
            const unit = unitsByKey.get(key);
            if (typeof cell !== 'number' || unit === undefined) return [key, cell];
            const converted = convertSensorValue(cell, unit, measurement);
            return [key, roundConverted(converted.value, converted.unit !== unit)];
          }),
        );
        return { ...point, values };
      })
    : value.points;
  return { ...value, sensors, points };
}
