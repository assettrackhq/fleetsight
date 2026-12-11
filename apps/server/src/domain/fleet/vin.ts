// What a VIN says about the vehicle — make, model, year, body, fuel, engine — from NHTSA's free decoder.
// Asked only when someone opens a unit's profile, and kept for good: a VIN never changes its answer.

import { env } from '../../config/env.js';
import { limits } from '../../config/limits.js';
import { failed } from '../../infra/log.js';
import { state } from '../../ports/index.js';

export type VehicleInfo = {
  make: string;
  model: string;
  year: string;
  body: string;
  fuel: string;
  engine: string;
  country: string;
};

/** vPIC answers with dozens of fields, most empty; these are the ones a fleet reads. */
export function readVpic(row: Record<string, string | null | undefined>): VehicleInfo {
  const f = (key: string) => (row[key] ?? '').trim();
  const litres = f('DisplacementL');
  const engine = [
    litres ? `${Number(litres).toFixed(1)} L` : '',
    f('EngineCylinders') ? `${f('EngineCylinders')} cyl` : '',
    f('EngineHP') ? `${Math.round(Number(f('EngineHP')))} hp` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    make: f('Make'),
    model: f('Model'),
    year: f('ModelYear'),
    body: f('BodyClass'),
    fuel: f('FuelTypePrimary'),
    engine,
    country: f('PlantCountry'),
  };
}

/** Null when it is switched off, the VIN is not 17 characters, or the decoder did not answer. */
export async function decodeVin(vin: string): Promise<VehicleInfo | null> {
  if (!env.vinDecoderUrl || !/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return null;
  const hit = await state().get<VehicleInfo>(`vin:${vin}`);
  if (hit) return hit;
  try {
    const res = await fetch(`${env.vinDecoderUrl}/${vin}?format=json`, {
      headers: { 'user-agent': 'fleet-console/1.0' },
      signal: AbortSignal.timeout(limits.lookups.vinDeadline),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { Results?: Record<string, string>[] };
    const row = body.Results?.[0];
    if (!row) return null;
    const info = readVpic(row);
    await state().set(`vin:${vin}`, info);
    return info;
  } catch (err) {
    failed('decoding a VIN', err, { host: new URL(env.vinDecoderUrl).host });
    return null;
  }
}
