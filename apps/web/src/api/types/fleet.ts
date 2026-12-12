// The fleet itself: a unit, where it has been, what its sensors said. The shapes come from
// @fleetsight-core/contract, which the server's own drift test holds to the answers these routes give.
export type {
  CardConfig,
  Channel,
  DataSeries,
  DataUsage,
  DeviceLogEntry,
  DeviceLogPage,
  Knocking,
  Knocks,
  Message,
  Messages,
  NewUnitGroup,
  Reach,
  SdState,
  Sensor,
  SensorSeries,
  Sensors,
  Track,
  TrackPoint,
  Trip,
  TripPurpose,
  Trips,
  Unit,
  UnitCard,
  UnitColor,
  UnitGroup,
  UnitGroupPatch,
  UnitGroups,
  UnitIcon,
  UnitPatch,
  UnitSensors,
  UnitStatus,
  Units,
  UnitView,
  UnitViews,
  VinInfo,
} from '@fleetsight-core/contract';

/// A zone is the console's alone: the settings screen edits one, and no route serves them yet, so
/// there is nothing for the contract to describe.
export type Zone = {
  id: string;
  name: string;
  kind: 'circle';
  lat: number;
  lon: number;
  radiusM: number;
  alertOn: 'enter' | 'exit' | 'both';
};

export type Zones = { zones: Zone[] };
