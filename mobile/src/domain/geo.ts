// Longitudes on the globe: zone paths and map framing keep a crossing path in one frame rather than
// letting a two-degree edge across 180° look like a walk around the world.

/** The longitude a whole turn nearest to `near`, so each edge takes the short way round. A value
 *  already within half a turn keeps its exact floating-point representation. */
export const nearestTurn = (lon: number, near: number) => {
  const delta = lon - near;
  if (delta > 180) return lon - 360 * Math.ceil((delta - 180) / 360);
  if (delta < -180) return lon + 360 * Math.ceil((-delta - 180) / 360);
  return lon;
};

/** A longitude moved into the contract's [-180, 180) range. */
export const wrapped = (lon: number) => {
  const turn = nearestTurn(lon, 0);
  return turn === 180 ? -180 : turn;
};

/** A path's longitudes in one frame, each edge the short way round; `near` starts a hole beside
 * its outline. */
export function unwrapped<P extends { lon: number }>(points: readonly P[], near?: number): P[] {
  let reference = near;
  return points.map((point) => {
    const lon = reference === undefined ? point.lon : nearestTurn(point.lon, reference);
    reference = lon;
    return lon === point.lon ? point : { ...point, lon };
  });
}
