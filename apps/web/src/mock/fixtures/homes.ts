// Where each demo unit drives its round, by id. Imports nothing, because the roads generator
// (`pnpm --filter @fleetsight/server gen:roads`) reads it too and routes a round of streets here.

type Point = [lat: number, lon: number];

const NAMED: Record<string, Point> = {
  v1: [25.8107, -80.24],
  v2: [25.858, -80.278],
  v3: [25.8705, -80.2063],
  v4: [25.7775, -80.172],
  v5: [25.81, -80.335],
  v6: [25.766, -80.219],
};

/** How many units follow the named six; units.ts gives them their names and states. */
export const CROWD = 24;

/**
 * Roughly where Biscayne Bay begins at a latitude: the shore runs south-west below downtown.
 * A centre east of it is mirrored back over the shore, so nobody's round is in the water.
 */
const shore = (lat: number) => (lat < 25.78 ? -80.2 - (25.78 - lat) * 0.85 : -80.195);

function crowdAt(k: number): Point {
  // A fixed scatter, not random, so every reload draws the same fleet.
  const lat = 25.7 + ((k * 0.0372) % 0.2);
  const lon = -80.36 + ((k * 0.0613) % 0.17);
  const edge = shore(lat);
  return [lat, lon > edge ? 2 * edge - lon : lon];
}

export const HOMES: Record<string, Point> = {
  ...NAMED,
  ...Object.fromEntries(Array.from({ length: CROWD }, (_, k) => [`v${k + 7}`, crowdAt(k)])),
};
