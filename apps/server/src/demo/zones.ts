// The stand's places: each depot's yard as a zone, so the map draws them and the zone screen has
// visits to list.
import { createZone, listZones } from '../domain/zones/index.js';
import { DEPOTS } from './depots.js';

const YARD_M = 300;
/// Teal, so a yard reads apart from the blue vans parked in it.
const COLOUR = '#2a9d9a';

/** A zone per depot; a second fill finds them by name and adds none. */
export async function makeDepots(): Promise<void> {
  const known = new Set((await listZones()).map((one) => one.name));
  for (const { city, ring } of DEPOTS) {
    const name = `Depot ${city}`;
    if (known.has(name)) continue;
    const [lat, lon] = ring[0]!;
    const made = await createZone(
      {
        name,
        shape: { kind: 'circle', lat, lon, radiusM: YARD_M },
        colour: COLOUR,
        description: `Where the ${city} vans start and end the day.`,
      },
      null,
    );
    if ('error' in made) throw new Error(`the demo zone ${name}: ${made.error}`);
  }
}
