// The fleet's catalog: the seven sources a telematics install reports on, every field each one
// answers with, the columns worked out from their neighbours and the short names for grouping.
import { WEATHER_CREDITS } from '@routly/contract';
import { defineCatalog, type FieldDef } from '../catalog.js';

/// Every source carries the unit it is about: the name a person reads, the id a filter names, and
/// the groups it is in. A unit in two groups is grouped under both, so group totals may overlap.
const UNIT = {
  unit: { label: 'Unit', kind: 'attr', shape: 'text' },
  unitId: { label: 'Unit id', kind: 'dimension', shape: 'text' },
  unitGroup: { label: 'Unit group', kind: 'dimension', shape: 'text' },
} as const satisfies Record<string, FieldDef>;

const DRIVER_FIELDS = {
  driverId: { label: 'Driver id', kind: 'dimension', shape: 'text' },
  driverName: { label: 'Driver name', kind: 'dimension', shape: 'text' },
  driverGroupId: { label: 'Driver group id', kind: 'dimension', shape: 'text' },
  driverGroup: { label: 'Driver group', kind: 'dimension', shape: 'text' },
} as const satisfies Record<string, FieldDef>;

const _DRIVER = { ...UNIT, ...DRIVER_FIELDS };

const SPEED = {
  label: 'Speed',
  kind: 'measure',
  shape: 'int',
  unit: 'kmh',
  align: 'right',
  additive: false,
} as const satisfies FieldDef;

/// Loaded only for a question that reads it, so an answer never holds weather without its credit.
const WEATHER = { credit: WEATHER_CREDITS['met-norway'] } as const;

const DAY = { label: 'Day', kind: 'dimension', shape: 'text' } as const satisfies FieldDef;

/// The camera's own state, read off the vehicle row rather than out of any source's rows.
const CAMERA = {
  sd: { label: 'SD card', kind: 'attr', shape: 'text' },
  obstructed: { label: 'Lens blocked', kind: 'attr', shape: 'text', align: 'right' },
  lastSeen: { label: 'Last seen', kind: 'attr', shape: 'stamp' },
  /// The status and the worst reason every unit answers with, worked out by the install.
  cameraStatus: { label: 'Camera', kind: 'attr', shape: 'text' },
  cameraReason: { label: 'Reason', kind: 'attr', shape: 'text' },
} as const satisfies Record<string, FieldDef>;

/**
 * Every field every source can answer with: what a filter may name, what a metric may aggregate and
 * what a column may show. `describe_schema` answers an agent from this, so a key here is a promise.
 * Field order is column order in a report that names no columns.
 */
export const FLEET_CATALOG = defineCatalog({
  sources: {
    trips: {
      grain: 'one interval, a trip or an idle; never raw telemetry',
      fields: {
        unit: UNIT.unit,
        unitId: UNIT.unitId,
        unitGroup: UNIT.unitGroup,
        ...DRIVER_FIELDS,
        day: DAY,
        kind: { label: 'Kind', kind: 'dimension', shape: 'text' },
        severity: { label: 'Severity', kind: 'dimension', shape: 'text' },
        began: { label: 'Began', kind: 'measure', shape: 'stamp', additive: false },
        ended: { label: 'Ended', kind: 'measure', shape: 'stamp', additive: false },
        distanceKm: {
          label: 'Distance',
          kind: 'measure',
          shape: 'num1',
          unit: 'km',
          align: 'right',
        },
        durationMin: { label: 'Driving', kind: 'measure', shape: 'min', align: 'right' },
        idleMin: { label: 'Idling', kind: 'measure', shape: 'min', align: 'right' },
        maxSpeedKmh: {
          label: 'Top speed',
          kind: 'measure',
          shape: 'int',
          unit: 'kmh',
          align: 'right',
          additive: false,
        },
        events: {
          label: 'Events',
          kind: 'measure',
          shape: 'int',
          align: 'right',
          instants: 'eventTimes',
        },
        /// Of the zones covering the unit, the first by name holding the trip's first or last fix.
        startZone: { label: 'Start zone', kind: 'dimension', shape: 'text' },
        endZone: { label: 'End zone', kind: 'dimension', shape: 'text' },
      },
    },
    events: {
      grain: 'one event a camera raised',
      fields: {
        unit: UNIT.unit,
        unitId: UNIT.unitId,
        unitGroup: UNIT.unitGroup,
        ...DRIVER_FIELDS,
        day: DAY,
        type: { label: 'Type', kind: 'dimension', shape: 'text' },
        status: { label: 'Review', kind: 'dimension', shape: 'text' },
        onBoard: { label: 'On board', kind: 'dimension', shape: 'text' },
        at: { label: 'Occurred', kind: 'measure', shape: 'stamp' },
        /// The level an alert gave the event; empty for one no alert graded.
        severity: {
          label: 'Severity',
          kind: 'measure',
          shape: 'int',
          align: 'right',
          additive: false,
        },
        speedKmh: SPEED,
        events: { label: 'Events', kind: 'measure', shape: 'int', align: 'right' },
        /// The hexagon the event fell in, by its street address and centre.
        place: { label: 'Place', kind: 'dimension', shape: 'text' },
        temperatureC: {
          label: 'Temperature',
          kind: 'measure',
          shape: 'num1',
          unit: 'celsius',
          align: 'right',
          additive: false,
          ...WEATHER,
        },
        /// The amount in the event's hour, which several events of one hour share.
        precipitationMm: {
          label: 'Precipitation (mm)',
          kind: 'measure',
          shape: 'num1',
          align: 'right',
          additive: false,
          ...WEATHER,
        },
        /// Yes or no; empty for an event whose weather is not known.
        iceRisk: { label: 'Ice risk', kind: 'dimension', shape: 'text', ...WEATHER },
      },
    },
    media: {
      grain: 'one clip or photo the install holds',
      fields: {
        unit: UNIT.unit,
        unitId: UNIT.unitId,
        unitGroup: UNIT.unitGroup,
        ...DRIVER_FIELDS,
        day: DAY,
        type: { label: 'Kind', kind: 'dimension', shape: 'text' },
        source: { label: 'Source', kind: 'dimension', shape: 'text' },
        status: { label: 'Status', kind: 'dimension', shape: 'text' },
        at: { label: 'Started', kind: 'measure', shape: 'stamp' },
        clips: { label: 'Clips', kind: 'measure', shape: 'int', align: 'right' },
        durationSec: {
          label: 'Length',
          kind: 'measure',
          shape: 'int',
          unit: 'sec',
          align: 'right',
        },
        dataBytes: { label: 'Data', kind: 'measure', shape: 'int', unit: 'bytes', align: 'right' },
      },
    },
    units: {
      grain: 'one unit, as it is now',
      fields: {
        unit: UNIT.unit,
        unitId: UNIT.unitId,
        unitGroup: UNIT.unitGroup,
        ...DRIVER_FIELDS,
        plate: { label: 'Plate', kind: 'dimension', shape: 'text' },
        type: { label: 'Model', kind: 'dimension', shape: 'text' },
        sd: CAMERA.sd,
        obstructed: CAMERA.obstructed,
        cameraStatus: CAMERA.cameraStatus,
        cameraReason: CAMERA.cameraReason,
        online: { label: 'Camera online', kind: 'attr', shape: 'text', align: 'right' },
        speedKmh: SPEED,
        odometerKm: {
          label: 'Odometer',
          kind: 'measure',
          shape: 'num1',
          unit: 'km',
          align: 'right',
          additive: false,
        },
        lastSeen: CAMERA.lastSeen,
      },
    },
    health: {
      grain: 'one unit with a camera on one day of the window, whether or not it said anything',
      fields: {
        unit: UNIT.unit,
        unitId: UNIT.unitId,
        unitGroup: UNIT.unitGroup,
        ...DRIVER_FIELDS,
        day: DAY,
        onlineHours: {
          label: 'Online hours',
          kind: 'measure',
          shape: 'int',
          unit: 'hours',
          align: 'right',
          instants: 'onlineEvidence',
        },
        windowHours: {
          label: 'Hours in window',
          kind: 'measure',
          shape: 'int',
          unit: 'hours',
          align: 'right',
        },
        clips: {
          label: 'Clips',
          kind: 'measure',
          shape: 'int',
          align: 'right',
          instants: 'clipEvidence',
        },
        events: {
          label: 'Events',
          kind: 'measure',
          shape: 'int',
          align: 'right',
          instants: 'eventEvidence',
        },
        dataBytes: {
          label: 'Data',
          kind: 'measure',
          shape: 'int',
          unit: 'bytes',
          align: 'right',
          instants: 'byteEvidence',
        },
        sd: CAMERA.sd,
        obstructed: CAMERA.obstructed,
        cameraStatus: CAMERA.cameraStatus,
        cameraReason: CAMERA.cameraReason,
        lastSeen: CAMERA.lastSeen,
      },
    },
    zoneVisits: {
      grain:
        'one stay of one unit in one zone, closed by the engine; one still open is not a row yet',
      fields: {
        unit: UNIT.unit,
        unitId: UNIT.unitId,
        unitGroup: UNIT.unitGroup,
        ...DRIVER_FIELDS,
        day: DAY,
        zone: { label: 'Zone', kind: 'dimension', shape: 'text' },
        entered: { label: 'Entered', kind: 'measure', shape: 'stamp', additive: false },
        left: { label: 'Left', kind: 'measure', shape: 'stamp', additive: false },
        dwellMin: { label: 'Dwell', kind: 'measure', shape: 'min', align: 'right' },
        visits: { label: 'Visits', kind: 'measure', shape: 'int', align: 'right', whole: true },
      },
    },
    stops: {
      grain:
        'one stop (a short halt inside a trip) or parking (the ignition off) the engine closed; one still open is not a row yet',
      fields: {
        unit: UNIT.unit,
        unitId: UNIT.unitId,
        unitGroup: UNIT.unitGroup,
        ...DRIVER_FIELDS,
        day: DAY,
        kind: { label: 'Kind', kind: 'dimension', shape: 'text' },
        began: { label: 'Began', kind: 'measure', shape: 'stamp', additive: false },
        ended: { label: 'Ended', kind: 'measure', shape: 'stamp', additive: false },
        durationMin: { label: 'Duration', kind: 'measure', shape: 'min', align: 'right' },
        /// Of the zones covering the unit, the first by name holding where it stood.
        zone: { label: 'Zone', kind: 'dimension', shape: 'text' },
        address: { label: 'Address', kind: 'attr', shape: 'text' },
      },
    },
  },

  /// Read off sums, not rows: `drivingMin` and `idleMin` are what the utilization preset names its
  /// two duration sums, and a health row's hours are summed over the window first.
  derived: {
    idleShare: {
      label: 'Idle share',
      align: 'right',
      op: 'share',
      part: 'idleMin',
      of: ['drivingMin', 'idleMin'],
    },
    onlineShare: {
      label: 'Online',
      align: 'right',
      op: 'share',
      part: 'onlineHours',
      of: ['windowHours'],
    },
    quietHours: {
      label: 'Quiet',
      align: 'right',
      op: 'difference',
      from: 'windowHours',
      minus: 'onlineHours',
      unit: 'hours',
    },
  },

  /// The three short names the console's templates have always grouped by, kept so a saved report
  /// that says `'unit'` still means `{ field: 'unitId' }`.
  dimensions: {
    unit: 'unitId',
    day: 'day',
    type: 'type',
    driver: 'driverId',
    driverGroup: 'driverGroupId',
  },
});

export type FleetSource = keyof typeof FLEET_CATALOG.sources;
