// The engine's name for each kind of zone, shared by the engine adapter and the reports that name
// a spot by the zone it lies in, so both hand the engine's point test the same shape.

/// The engine's name for each kind of zone.
export const ENGINE_TYPE = { circle: 'CIRCLE', line: 'LINE', polygon: 'POLYGON' } as const;
