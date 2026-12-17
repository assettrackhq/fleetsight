// The stand's drivers: one per unit, assigned to it by hand from the first day, so trips name who
// drove them. A second fill finds them already there and adds none.
import { assign, createDriver, listDrivers } from '../domain/drivers/index.js';

const NAMES = [
  'Anna Nowak',
  'Piotr Kowalski',
  'Ewa Wiśniewska',
  'Marek Lewandowski',
  'Katarzyna Zielińska',
  'Tomasz Wójcik',
  'Magdalena Kamińska',
  'Paweł Szymański',
  'Agnieszka Woźniak',
  'Michał Dąbrowski',
  'Joanna Kozłowska',
  'Krzysztof Jankowski',
];

/// The drivers it made; none when the organisation already has drivers, real or from a fill before.
export async function assignDrivers(since: Date, vehicleIds: string[]): Promise<string[]> {
  const known = await listDrivers({ offset: 0, limit: 1 });
  if ('error' in known || known.total > 0) return [];
  const drivers: string[] = [];
  for (const [i, vehicleId] of vehicleIds.entries()) {
    const made = await createDriver({
      name: NAMES[i] ?? `Driver ${i + 1}`,
      employeeNumber: `E-${String(i + 1).padStart(3, '0')}`,
      trackingSince: since.toISOString().slice(0, 10),
    });
    if ('error' in made) throw new Error(made.error);
    const assigned = await assign(made.id, { vehicleId, beganAt: since.toISOString() }, null);
    if (!assigned || 'error' in assigned)
      throw new Error(`no assignment for ${vehicleId}: ${assigned?.error ?? 'no driver'}`);
    drivers.push(made.id);
  }
  return drivers;
}
