// Which holes of the heard thread were tried and not filled, so a message on time does not wait for
// a try that would fail again. Kept by the process: a restart may bring the code that fills them.
import type { AlertRow } from '../../db/schema.js';
import { isHeard } from './alerts.js';
import type { TripSettings } from './tripSettings.js';

type Try = { inputs: string; failed: boolean };
const tries = new Map<string, Try>();

/// What a try at the unit's hole depends on beside its stored messages: its heard alerts, its trip
/// settings and its sensors.
async function inputsOf(vehicleId: string, rows: AlertRow[], settings: TripSettings) {
  // Loaded here: the sensors module asks for recomputes through this adapter.
  const { sensorsOf } = await import('../../domain/sensors/index.js');
  const alerts = rows
    .filter(isHeard)
    .map(({ id, trigger, timing, filters }) => ({ id, trigger, timing, filters }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify([alerts, settings, (await sensorsOf([vehicleId])).get(vehicleId)]);
}

/// Notes a turn of a try. One that spans turns keeps the inputs of its first, so a change made in the
/// middle of it counts as one since.
export async function tryingHole(vehicleId: string, rows: AlertRow[], settings: TripSettings) {
  if (tries.get(vehicleId)?.failed === false) return;
  tries.set(vehicleId, { inputs: await inputsOf(vehicleId, rows, settings), failed: false });
}

export function holeNotFilled(vehicleId: string): void {
  const one = tries.get(vehicleId);
  if (one) one.failed = true;
}

export const forgetHoleTry = (vehicleId: string): boolean => tries.delete(vehicleId);

/// The holes a message on time still asks for: all but those whose last try failed on what the unit
/// has now.
export async function holesToAsk(
  holes: Map<string, string>,
  covering: Map<string, AlertRow[]>,
  trips: Map<string, TripSettings>,
  defaults: TripSettings,
): Promise<Map<string, string>> {
  const out = new Map(holes);
  for (const vehicleId of holes.keys()) {
    const last = tries.get(vehicleId);
    const rows = covering.get(vehicleId);
    if (!last?.failed || !rows) continue;
    const settings = trips.get(vehicleId) ?? defaults;
    if (last.inputs === (await inputsOf(vehicleId, rows, settings))) out.delete(vehicleId);
  }
  return out;
}
