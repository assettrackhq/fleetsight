// How a zone's edges run. No zod in here: the console's map draws zones with it, and the server tests
// points with it, so the two agree on which way round an edge goes.

/**
 * A path's longitudes moved by whole turns so that every step goes the short way round, as each edge
 * of a zone does: a ring drawn across the 180° meridian comes out in one piece, part of it past ±180.
 * The first point stays put unless `near` is given, when it moves to the turn closest to that
 * longitude, so a hole lands in its outline's frame.
 */
export function unwrapped<P extends { lon: number }>(points: P[], near?: number): P[] {
  let last = near;
  return points.map((p) => {
    const lon = last === undefined ? p.lon : p.lon - 360 * Math.round((p.lon - last) / 360);
    last = lon;
    return lon === p.lon ? p : { ...p, lon };
  });
}

/// A longitude moved by whole turns into [-180, 180).
export const wrapped = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;
