// The words an alert's templates are filled with, from what its firing measured.
import {
  faultName,
  HOUR_S,
  localAt,
  type Measurement,
  MINUTE_S,
  namesTown,
  PLAIN_MEASUREMENT,
  TOWNS_CREDIT,
  toSpeed,
  typeName,
  UNIT_TEXT,
} from '@routly/contract';
import { eq } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { type AlertFiringRow, vehicle } from '../../db/schema.js';
import { addressAt } from '../core/index.js';
import { readSettings } from '../settings/index.js';

export const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function spoken(seconds: number): string {
  const h = Math.floor(seconds / HOUR_S);
  const min = Math.floor((seconds % HOUR_S) / MINUTE_S);
  const s = Math.round(seconds % MINUTE_S);
  if (h > 0) return min > 0 ? `${h} h ${min} min` : `${h} h`;
  if (min > 0) return s > 0 ? `${min} min ${s} s` : `${min} min`;
  return `${s} s`;
}

/// The values a template fills from the firing; a field the firing lacks is not there. The speed is
/// written in `measurement`'s speed unit, which is the plain km/h for anyone with no known user.
export async function valuesOf(
  firing: AlertFiringRow,
  card: string | null,
  measurement: Measurement = PLAIN_MEASUREMENT,
): Promise<Record<string, string>> {
  const settings = await readSettings();
  const t = firing.trigger;
  const unit = firing.vehicleId
    ? (
        await db
          .select({ plate: vehicle.plate })
          .from(vehicle)
          .where(eq(vehicle.id, firing.vehicleId))
      )[0]
    : undefined;
  const ms = firing.at.getTime();
  const wall = new Date(ms + localAt(ms, settings.timezone).offset);
  const values: Record<string, string> = {
    unit: firing.unitName,
    time: wall.toISOString().replace('T', ' ').slice(0, 16),
    event:
      typeof t.type === 'string'
        ? typeof t.fault === 'string'
          ? `${typeName(t.type)}: ${faultName(t.fault)}`
          : typeName(t.type)
        : typeof t.reason === 'string'
          ? typeName(t.reason)
          : firing.alertName,
  };
  if (unit?.plate) values.plate = unit.plate;
  const speed = num(t.speed) ?? num(t.maxSpeed);
  if (speed !== null)
    values.speed = `${Math.round(toSpeed(speed, measurement.speed))} ${UNIT_TEXT.speed[measurement.speed]}`;
  const duration = num(t.duration);
  if (duration !== null) values.duration = spoken(duration);
  const value = num(t.value);
  if (value !== null) values.value = String(value);
  const lat = num(t.lat);
  const lon = num(t.lon);
  const address = lat !== null && lon !== null ? await addressAt(lat, lon) : null;
  if (address) values.address = address;
  if (namesTown(address)) values.addressCredit = TOWNS_CREDIT;
  if (typeof t.zone === 'string' && t.zone !== '') values.zone = t.zone;
  if (env.consoleUrl)
    values.link = card ? `${env.consoleUrl}/events/${card}` : `${env.consoleUrl}/log/alerts`;
  return values;
}
