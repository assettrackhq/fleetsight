// The sensor values a feed decision needs, read only for the batch's own messages and without
// touching the live feed's span memory or columns.
import type { NormalizedMessage } from 'fleet-telematics-engine';
import type { VehicleMessages } from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import type { AlertRow } from '../../db/schema.js';
import { type SensorDefs, type SensorValue, usesPrev } from '../sensors/index.js';
import { type BaseUnit, baseUnits, windowRows } from './engineInputs.js';
import { inputsFor } from './lookBack.js';
import { runSpan } from './seed.js';
import { alertReadings } from './sensorReadings.js';

export async function decisionInputs(
  entries: VehicleMessages[],
  covering: Map<string, AlertRow[]>,
  known?: SensorDefs,
): Promise<VehicleMessages[]> {
  if (entries.length === 0) return entries;
  const units = await baseUnits(entries, { known, covering, engine: false });
  if (units.length === 0) return entries;
  const items = units.flatMap((unit) => {
    const fixed = !usesPrev(unit.set) && unit.entry.messages.every((m) => m.positionValid);
    return unit.entry.messages.map((message) => ({ unit, message, fixed }));
  });
  if (items.length === 0) return entries;
  const rows = await windowRows(
    items.map(({ unit, message, fixed }) => ({
      ident: unit.ident,
      from: message.timestamp,
      to: message.timestamp,
      fixed,
    })),
  );
  const inputs = await inputsFor(
    items.map(({ unit }, i) => ({ ident: unit.ident, set: unit.set, rows: rows[i] ?? [] })),
  );
  const budget = { left: limits.sensors.lookBackPageMost };
  const values: (Map<string, SensorValue> | undefined)[] = [];
  for (const [i, item] of items.entries()) {
    const { values: found } = await runSpan(item.unit.ident, item.unit.set, inputs[i] ?? [], {
      bounded: true,
      budget,
    });
    values.push(found[0]);
  }
  const out = new Map<VehicleMessages, VehicleMessages>();
  const byUnit = new Map<BaseUnit, NormalizedMessage[]>();
  for (const unit of units) byUnit.set(unit, []);
  for (const [i, item] of items.entries()) {
    const list = byUnit.get(item.unit) as NormalizedMessage[];
    const rawData = item.unit.asked.length
      ? { ...item.message.rawData, ...alertReadings(item.unit.asked, values[i]) }
      : item.message.rawData;
    list.push({ ...item.message, rawData });
  }
  for (const unit of units)
    out.set(unit.entry, { ...unit.entry, messages: byUnit.get(unit) ?? [] });
  return entries.map((entry) => out.get(entry) ?? entry);
}
