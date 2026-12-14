// Info: what is known about the unit now, as a list, as large figures or on a map; the map can add
// the period's track and tasks. Across many units, a table of one row each or a map of them all.

import { useMemo, useState } from 'react';
import {
  type EventPage,
  type Reach,
  type Sensor,
  type Sensors,
  type Track,
  type TrackPoint,
  type Unit,
  useLoad,
  type VinInfo,
} from '@/api';
import { MetaBadge } from '@/components/domain/MetaBadge';
import { FleetMap, type Mark, TrackMap } from '@/components/domain/maps';
import { SensorValue } from '@/components/domain/sensors/look';
import { UnitVehicle } from '@/components/domain/vehicle-icon';
import { MapPin } from '@/components/icons';
import { useGo } from '@/components/nav';
import { Dot } from '@/components/ui/badge';
import { ROW_SKELETON, Skeletons } from '@/components/ui/feedback';
import { ScrollArea } from '@/components/ui/scroll';
import { type Column, DataTable } from '@/components/ui/table';
import { CAMERA_META, reasonsText } from '@/domain/camera';
import { SD_META, UNIT_META } from '@/domain/meta';
import { ago, dist, hours, label, span, speed, spotOf } from '@/format';
import { m } from '@/paraglide/messages.js';
import { Items } from './items';
import { type BodyProps, type Config, type Item, picked, type Source } from './model';
import { STACK_MIN, useHeight } from './number';
import { cameraText, useReach } from './reach';
import { useScopeUnits } from './scope';

const NO_POINTS: TrackPoint[] = [];
const NO_MARKS: Mark[] = [];

const COMPASS = [
  m.unit_text_compass_n(),
  m.unit_text_compass_ne(),
  m.unit_text_compass_e(),
  m.unit_text_compass_se(),
  m.unit_text_compass_s(),
  m.unit_text_compass_sw(),
  m.unit_text_compass_w(),
  m.unit_text_compass_nw(),
];

const FIELDS = [
  { key: 'status', label: m.common_term_status() },
  { key: 'speed', label: m.common_term_speed() },
  { key: 'heading', label: m.common_term_heading() },
  { key: 'ignition', label: m.common_term_ignition() },
  { key: 'since', label: m.unit_field_in_this_state() },
  { key: 'seen', label: m.common_term_last_seen() },
  { key: 'address', label: m.common_term_address() },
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
const FROM_VIN = new Set(['make', 'model', 'fuel', 'engine']);

function MapBody({ scope, config, period, go }: BodyProps) {
  const unit = scope.unit as Unit;
  const picks = (key: string) => config.fields.includes(key);
  const from = encodeURIComponent(period.from);
  const to = encodeURIComponent(period.to);
  const { data: track, loading: tracking } = useLoad<Track>(
    picks('track') ? `/vehicles/${unit.id}/track?from=${from}&to=${to}` : null,
  );
  const { data: events } = useLoad<EventPage>(
    picks('tasks') ? `/events?unit=${unit.id}&from=${from}&to=${to}&pageSize=100` : null,
    60_000,
  );
  const toMap = () => go('chronology', undefined, 'map');
  const here = config.fields.length === 0 || picks('position');
  // biome-ignore lint/correctness/useExhaustiveDependencies: new marks only when what they show changes
  const marks = useMemo<Mark[]>(() => {
    const tasks: Mark[] = picks('tasks')
      ? (events?.events ?? []).flatMap(({ event: e }) => {
          const spot = spotOf(e.position);
          return spot
            ? [
                {
                  ...spot,
                  tone: 'warning' as const,
                  kind: 'event' as const,
                  title: label(e.type),
                  onClick: () => go('chronology', e.id),
                },
              ]
            : [];
        })
      : [];
    const position: Mark[] = here
      ? [
          {
            lat: unit.position.latitude,
            lon: unit.position.longitude,
            tone: 'accent',
            title: unit.name,
            onClick: toMap,
          },
        ]
      : [];
    const all = [...tasks, ...position];
    return all.length ? all : NO_MARKS;
  }, [unit.position.latitude, unit.position.longitude, events, config.fields]);
  return (
    <div className="relative h-full">
      <TrackMap points={picks('track') ? (track?.points ?? NO_POINTS) : NO_POINTS} marks={marks} />
      {unit.address && picks('address') ? (
        <button
          type="button"
          onClick={toMap}
          className="absolute bottom-2 left-2 max-w-[calc(100%-1rem)] cursor-pointer truncate rounded-md border border-border bg-card/95 px-2 py-1 text-left text-label shadow-card"
        >
          {unit.address}
        </button>
      ) : null}
      {picks('track') && tracking ? (
        <span className="pointer-events-none absolute top-2 left-2 rounded-md border border-border bg-card/95 px-2 py-1 text-label text-muted-foreground shadow-card">
          {m.unit_text_loading_track()}
        </span>
      ) : null}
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
    heading: `${COMPASS[Math.round(unit.position.direction / 45) % 8]} · ${Math.round(unit.position.direction)}°`,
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
  const v = useLoad<VinInfo>(
    unit.vin && shown.some((f) => FROM_VIN.has(f.key)) ? `/vehicles/${unit.id}/vin` : null,
  ).data?.vehicle;
  const reach = useReach(
    unit,
    shown.some((f) => f.key === 'link'),
  );
  // The unit's own ignition sensor, in its words and tone, where it has one.
  const ignition = useLoad<Sensors>(
    shown.some((f) => f.key === 'ignition') ? `/vehicles/${unit.id}/sensors` : null,
    30_000,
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
 * One row per unit of the scope, its name first and then the picked fields. The decoded VIN is
 * not read per row: make, model, fuel and engine show what the unit row itself carries.
 */
function TableBody({ scope, config }: BodyProps) {
  const units = useScopeUnits(scope);
  const navigate = useGo();
  if (!units) return <Skeletons n={4} className={ROW_SKELETON} />;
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
    ...listed(config)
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
    <DataTable
      dense
      height="h-full"
      rows={units}
      columns={columns}
      onRowClick={(u) => navigate(`/units/${u.id}`)}
    />
  );
}

/** Every unit of the scope where it is now; a click opens the unit. */
function FleetBody({ scope }: BodyProps) {
  const units = useScopeUnits(scope);
  const navigate = useGo();
  return <FleetMap units={units ?? []} onSelect={(id) => navigate(`/units/${id}`)} />;
}

const ListBody = (props: BodyProps) => <Items items={useValues(props)} />;

/**
 * Each field as a figure of its own, its name small above it, as many to a row as fit. A card one
 * row tall sets each name beside its figure on a single line, and drops the ones that do not fit.
 */
function FiguresBody(props: BodyProps) {
  const items = useValues(props);
  const [box, setBox] = useState<HTMLElement | null>(null);
  const short = useHeight(box, STACK_MIN) < STACK_MIN;
  return short ? (
    <dl ref={setBox} className="flex h-full flex-wrap content-start gap-x-4 overflow-hidden">
      {items.map((item) => (
        <div key={item.key} className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap">
          <dt className="text-label text-muted-foreground">{item.label}</dt>
          <dd className="truncate text-figure leading-5 font-semibold tabular-nums">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  ) : (
    <ScrollArea ref={setBox} className="h-full">
      <dl className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-x-4 gap-y-3">
        {items.map((item) => (
          <div key={item.key} className="flex min-w-0 flex-col gap-1.5">
            <dt className="truncate text-label text-muted-foreground">{item.label}</dt>
            <dd className="truncate text-figure-lg leading-tight font-semibold tabular-nums">
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
    </ScrollArea>
  );
}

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
