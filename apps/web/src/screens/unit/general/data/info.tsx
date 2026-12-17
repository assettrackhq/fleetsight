// Info: what is known about the unit now, as a list, as large figures or on a map; the map can add
// the period's track and tasks. Across many units, a table of one row each or a map of them all.

import { useCallback, useMemo, useRef } from 'react';
import {
  type Reach,
  type Sensor,
  type Sensors,
  type Track,
  type TrackPoint,
  type Unit,
  useLoad,
  type VinInfo,
  type Zones,
} from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { ZoneChips } from '@/components/domain/chips';
import { MetaBadge } from '@/components/domain/MetaBadge';
import { FleetMap, type Mark, TrackMap } from '@/components/domain/maps';
import { SensorValue } from '@/components/domain/sensors/look';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { MapPin } from '@/components/icons';
import { useGo } from '@/components/nav';
import { Dot } from '@/components/ui/badge';
import { ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { type Column, DataTable } from '@/components/ui/table';
import { CAMERA_META, reasonsText } from '@/domain/camera';
import { SD_META, UNIT_META } from '@/domain/meta';
import { ago, dist, hours, span, speed } from '@/format';
import { m } from '@/paraglide/messages.js';
import { useAllEvents, useQuery } from '../../load';
import { headingText, locatedUnits, marksFor, showsVin } from './info-helpers';
import { Figures, Items } from './items';
import { type BodyProps, type Config, type Item, picked, type Source } from './model';
import { cameraText, useReach } from './reach';
import { RetryProblem } from './retry-problem';
import { useScopeUnits } from './scope';

const NO_POINTS: TrackPoint[] = [];
const NO_MARKS: Mark[] = [];

const BADGE =
  'pointer-events-none absolute top-2 left-2 rounded-md border border-border bg-card/95 px-2 py-1 text-label text-muted-foreground shadow-card';
const ERROR_BOX =
  'absolute top-2 right-2 z-10 flex max-w-[calc(100%-1rem)] items-center gap-2 rounded-md border border-border bg-card/95 px-2 py-1 shadow-card';

const FIELDS = [
  { key: 'status', label: m.common_term_status() },
  { key: 'speed', label: m.common_term_speed() },
  { key: 'heading', label: m.common_term_heading() },
  { key: 'ignition', label: m.common_term_ignition() },
  { key: 'since', label: m.unit_field_in_this_state() },
  { key: 'seen', label: m.common_term_last_seen() },
  { key: 'address', label: m.common_term_address() },
  { key: 'zones', label: m.common_term_zones() },
  { key: 'position', label: m.common_term_position() },
  { key: 'track', label: m.unit_field_track() },
  { key: 'tasks', label: m.common_term_tasks() },
  { key: 'name', label: m.common_term_name() },
  { key: 'plate', label: m.common_term_plate() },
  { key: 'vin', label: m.common_term_vin() },
  { key: 'make', label: m.common_term_make() },
  { key: 'model', label: m.common_term_model() },
  { key: 'fuel', label: m.common_term_fuel() },
  { key: 'engine', label: m.common_term_engine() },
  { key: 'odometer', label: m.common_term_odometer() },
  { key: 'engineHours', label: m.common_term_engine_hours() },
  { key: 'link', label: m.common_term_camera() },
  { key: 'sd', label: m.common_term_sd_card() },
];

const MAP_ONLY = new Set(['position', 'track', 'tasks']);
const LIST = FIELDS.filter((f) => !MAP_ONLY.has(f.key));
const LIST_DEFAULT = ['status', 'link', 'speed', 'ignition', 'since', 'address'];

/** The list fields a config shows: the picked ones, or the short default. */
const listed = (config: Config) => {
  const keys = config.fields.filter((k) => !MAP_ONLY.has(k));
  return picked(LIST, keys.length ? keys : LIST_DEFAULT);
};

function MapBody({ scope, config, period, go }: BodyProps) {
  const unit = scope.unit as Unit;
  const picks = (key: string) => config.fields.includes(key);
  const from = encodeURIComponent(period.from);
  const to = encodeURIComponent(period.to);
  const trackLoad = useQuery<Track>(
    picks('track') ? `/vehicles/${unit.id}/track?from=${from}&to=${to}` : null,
  );
  const taskLoad = useAllEvents(
    picks('tasks')
      ? `/events?unit=${unit.id}&from=${from}&to=${to}&pageSize=${PAGE_SIZE.period}`
      : null,
    POLL_MS.slow,
  );
  const zoneLoad = useLoad<Zones>('/zones');
  const zones = zoneLoad.error ? undefined : zoneLoad.data?.zones;
  const tasks = picks('tasks');
  // A poll hands a new `unit` and every render a new `go`, and rebuilding the marks collapses
  // fanned clusters, so the memo follows only what a mark shows.
  const goes = useRef(go);
  goes.current = go;
  const toMap = useCallback(() => goes.current('chronology', undefined, 'map'), []);
  const lat = unit.position?.latitude;
  const lon = unit.position?.longitude;
  const here = config.fields.length === 0 || picks('position');
  // biome-ignore lint/correctness/useExhaustiveDependencies: the unit counts by id and position
  const marks = useMemo<Mark[]>(() => {
    const all = marksFor({
      unit,
      here,
      tasks,
      events: taskLoad.data,
      onTask: (id) => goes.current('chronology', id),
      onPosition: toMap,
    });
    return all.length ? all : NO_MARKS;
  }, [unit.id, lat, lon, here, tasks, taskLoad.data, toMap]);
  const error = trackLoad.error ?? taskLoad.error ?? zoneLoad.error;
  const reloadAll = () => {
    trackLoad.reload();
    taskLoad.reload();
    zoneLoad.reload();
  };
  return (
    <div className="relative h-full">
      <TrackMap
        points={picks('track') ? (trackLoad.data?.points ?? NO_POINTS) : NO_POINTS}
        marks={marks}
        zones={zones}
      />
      {unit.address && picks('address') ? (
        <button
          type="button"
          onClick={toMap}
          className="absolute bottom-2 left-2 max-w-[calc(100%-1rem)] cursor-pointer truncate rounded-md border border-border bg-card/95 px-2 py-1 text-left text-label shadow-card"
        >
          {unit.address}
        </button>
      ) : null}
      {picks('track') && trackLoad.loading ? (
        <span className={BADGE}>{m.unit_text_loading_track()}</span>
      ) : null}
      <RetryProblem error={error} onRetry={reloadAll} className={ERROR_BOX} />
    </div>
  );
}

/** Every list field's value for a unit; the decoded VIN's when it was read. */
function valuesOf(
  unit: Unit,
  v?: VinInfo['vehicle'],
  reach: Reach | null = null,
  ignition?: Sensor,
): Record<string, Item['value']> {
  const meta = UNIT_META[unit.status];
  const value: Record<string, Item['value']> = {
    status: (
      <span className="inline-flex items-center gap-1.5">
        <Dot tone={meta.tone} />
        {meta.label}
      </span>
    ),
    speed: speed(unit.position.speed),
    heading: headingText(unit.position.direction),
    ignition: ignition ? (
      <SensorValue reading={ignition} />
    ) : unit.acc ? (
      m.common_badge_on()
    ) : (
      m.common_badge_off()
    ),
    since: span(unit.stateMs),
    seen: ago(unit.lastSeenAt),
    address: unit.address ?? '—',
    zones: <ZoneChips zones={unit.zones} />,
    name: unit.name,
    plate: unit.plate || '—',
    vin: unit.vin || '—',
    make: v?.make || '—',
    model: v?.model || unit.model || '—',
    fuel: v?.fuel || '—',
    engine: v?.engine || '—',
    odometer: dist(unit.odometerKm, 0),
    engineHours: hours(unit.engineHours),
    link: (
      <span
        className="inline-flex min-w-0 items-center gap-1.5"
        title={CAMERA_META[unit.cameraHealth.status].label}
      >
        <Dot tone={CAMERA_META[unit.cameraHealth.status].tone} />
        <span className="truncate">
          {reasonsText(unit) ??
            (unit.cameraHealth.status === 'working'
              ? cameraText(unit, reach)
              : CAMERA_META[unit.cameraHealth.status].label)}
        </span>
      </span>
    ),
    sd: <MetaBadge map={SD_META} value={unit.cameraSd} />,
  };
  return value;
}

/** The picked list fields with this unit's values. */
function useValues({ scope, config }: BodyProps): Item[] {
  const unit = scope.unit as Unit;
  const shown = listed(config);
  const v = useLoad<VinInfo>(unit.vin && showsVin(shown) ? `/vehicles/${unit.id}/vin` : null).data
    ?.vehicle;
  const reach = useReach(
    unit,
    shown.some((f) => f.key === 'link'),
  );
  // The unit's own ignition sensor, in its words and tone, where it has one.
  const ignition = useLoad<Sensors>(
    shown.some((f) => f.key === 'ignition') ? `/vehicles/${unit.id}/sensors` : null,
    POLL_MS.steady,
  ).data?.sensors.find((s) => s.type === 'ignition');
  const value = valuesOf(unit, v, reach, ignition);
  return shown.map((f) => ({ ...f, value: value[f.key] }));
}

/** Sortable text of a unit's field, where the field has one. */
const SORTS: Partial<Record<string, (u: Unit) => string | number>> = {
  status: (u) => u.status,
  speed: (u) => u.position.speed,
  seen: (u) => u.lastSeenAt ?? '',
  address: (u) => u.address ?? '',
  odometer: (u) => u.odometerKm,
  engineHours: (u) => u.engineHours,
  plate: (u) => u.plate,
};

/**
 * One row per unit of the scope, its name first and then the picked fields. The decoded VIN is not
 * read per row: make, model, fuel and engine show what the unit row itself carries.
 */
function TableBody({ scope, config }: BodyProps) {
  const { units, error } = useScopeUnits(scope);
  const navigate = useGo();
  const shown = listed(config);
  if (!units)
    return error ? <RetryProblem error={error} /> : <Skeletons n={4} className={ROW_SKELETON} />;
  const columns: Column<Unit>[] = [
    {
      key: 'name',
      header: m.common_term_unit(),
      cell: (u) => (
        <span className="flex items-center gap-1.5">
          <UnitVehicle unit={u} size={16} />
          {u.name}
        </span>
      ),
      sort: (u) => u.name,
    },
    ...shown
      .filter((f) => f.key !== 'name')
      .map(
        (f): Column<Unit> => ({
          key: f.key,
          header: f.label,
          className: f.key === 'address' ? 'max-w-60 truncate' : undefined,
          cell: (u) => valuesOf(u)[f.key],
          sort: SORTS[f.key],
        }),
      ),
  ];
  return (
    <div className="flex h-full flex-col">
      <RetryProblem error={error} />
      <div className="min-h-0 flex-1">
        <DataTable
          dense
          height="h-full"
          rows={units}
          columns={columns}
          onRowClick={(u) => navigate(`/units/${u.id}`)}
        />
      </div>
    </div>
  );
}

/** Every unit of the scope where it is now; a click opens the unit. */
function FleetBody({ scope }: BodyProps) {
  const { units, error } = useScopeUnits(scope);
  const navigate = useGo();
  if (error && !units) return <RetryProblem error={error} />;
  return (
    <div className="relative h-full">
      <RetryProblem error={error} className={ERROR_BOX} />
      <FleetMap
        units={units ? locatedUnits(units) : []}
        onSelect={(id) => navigate(`/units/${id}`)}
      />
      {units === null ? <span className={BADGE}>{m.unit_text_loading_units()}</span> : null}
    </div>
  );
}

const ListBody = (props: BodyProps) => <Items items={useValues(props)} />;

const FiguresBody = (props: BodyProps) => <Figures items={useValues(props)} />;

const BODIES = { map: MapBody, number: FiguresBody, table: TableBody };
const MANY = { map: FleetBody, table: TableBody };
const Body = (props: BodyProps) => {
  const shown = props.config.show;
  const Shown = props.scope.unit
    ? (BODIES[shown as keyof typeof BODIES] ?? ListBody)
    : (MANY[shown as keyof typeof MANY] ?? TableBody);
  return <Shown {...props} />;
};

export const INFO: Source = {
  key: 'info',
  label: m.common_term_info(),
  icon: MapPin,
  shows: ['list', 'number', 'map', 'table'],
  many: ['table', 'map'],
  defaults: { show: 'list', fields: [], only: {} },
  size: { w: 3, h: 2 },
  flush: (show) => show !== 'number',
  useFields: () => FIELDS,
  Body,
};
