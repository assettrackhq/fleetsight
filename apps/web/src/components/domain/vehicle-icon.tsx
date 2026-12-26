// The vehicle a unit is drawn as on the map, standing still, for pickers and lists off the map.

import { createContext, memo, useContext, useEffect, useReducer, useRef } from 'react';
import type { Unit, UnitColor, UnitStatus } from '@/api';
import { type Icon, ParkSign, StopSign } from '@/components/icons';
import { Dot } from '@/components/ui/badge';
import { hasCamera } from '@/domain/camera';
import { cameraTone, lineLabel, UNIT_META } from '@/domain/meta';
import { cn } from '@/lib/cn';
import { STILL_PITCH, showPixels, type VehicleKind, vehicleStill, whenVehicle } from './vehicle';
import { lieFlat } from './vehicle-cue';
import { PAINT } from './vehicle-paint';

/** The heading that shows the nose and the near side. */
const NEAR_SIDE = 225;

interface VehicleIconProps {
  kind: VehicleKind;
  color?: UnitColor;
  /** Compass degrees; the default shows the nose and the near side. */
  heading?: number;
  /** The square it fits in, in CSS px. */
  size?: number;
  className?: string;
}

/** Draws the still if its model is in, else clears the old kind's pixels while it loads. */
export function paintStill(
  el: HTMLCanvasElement,
  kind: VehicleKind,
  color: UnitColor,
  heading: number,
  size: number,
) {
  const image = vehicleStill(kind, PAINT[color], heading);
  if (!image) {
    el.getContext('2d')?.clearRect(0, 0, el.width, el.height);
    return;
  }
  // The most whole device pixels per art pixel that still fit the square; a square smaller than
  // the vehicle shrinks it smoothly rather than letting it spill out.
  const most = size / Math.max(image.width, image.height);
  const whole = Math.floor(most * devicePixelRatio) / devicePixelRatio;
  showPixels(el, image.width, image.height, whole > 0 ? whole : most);
  el.getContext('2d')?.putImageData(image, 0, 0);
}

export function VehicleIcon({
  kind,
  color = 'blue',
  heading = NEAR_SIDE,
  size = 48,
  className,
}: VehicleIconProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [loaded, arrived] = useReducer((n: number) => n + 1, 0);
  useEffect(() => whenVehicle(kind, arrived), [kind]);

  useEffect(() => {
    const el = ref.current;
    if (el && loaded) paintStill(el, kind, color, heading, size);
  }, [kind, color, heading, size, loaded]);

  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <canvas ref={ref} aria-hidden />
    </span>
  );
}

/** The fleet the frame keeps fresh, so a row that knows only a unit's id can still draw it. */
export const FleetUnits = createContext<readonly Unit[] | null>(null);

type Drawn = Pick<Unit, 'icon' | 'color' | 'connected' | 'status' | 'cameraChannels'>;

const SIGN: Partial<Record<UnitStatus, Icon>> = { idle: StopSign, stopped: ParkSign };

/** A unit's own vehicle beside its name, from the unit or, failing that, its id. With `camera` it
 *  also says whether the camera is on the line: faded and grey while it is not, and named so; with
 *  `dot`, the same as a green or grey dot at its foot, the vehicle drawn in full; a unit without a
 *  camera has neither. With
 *  `status` it stands as the fleet map shows it: on its road while on a trip, with STOP while it
 *  stops there and P once parked, and named so. */
export function UnitVehicle({
  unit: given,
  id,
  camera,
  dot,
  ...rest
}: {
  unit?: Drawn | null;
  id?: string | null;
  size?: number;
  camera?: boolean;
  dot?: boolean;
  status?: boolean;
  className?: string;
}) {
  const fleet = useContext(FleetUnits);
  const unit = given ?? (id && fleet ? unitById(fleet).get(id) : undefined);
  if (!unit) return null;
  const films = hasCamera(unit);
  return <UnitVehicleView unit={unit} camera={camera && films} dot={dot && films} {...rest} />;
}

const byId = new WeakMap<readonly Unit[], Map<string, Unit>>();

/** The fleet indexed once per poll, so a list of icons does not scan it once each. */
function unitById(fleet: readonly Unit[]) {
  let index = byId.get(fleet);
  if (!index) {
    index = new Map(fleet.map((u) => [u.id, u]));
    byId.set(fleet, index);
  }
  return index;
}

interface ViewProps {
  unit: Drawn;
  size?: number;
  camera?: boolean;
  dot?: boolean;
  status?: boolean;
  className?: string;
}

/** Compared by what it draws, so a poll that handed over a fresh but equal unit repaints nothing. */
const sameView = (a: ViewProps, b: ViewProps) =>
  a.unit.icon === b.unit.icon &&
  a.unit.color === b.unit.color &&
  a.unit.connected === b.unit.connected &&
  a.unit.status === b.unit.status &&
  a.size === b.size &&
  a.camera === b.camera &&
  a.dot === b.dot &&
  a.status === b.status &&
  a.className === b.className;

const UnitVehicleView = memo(function UnitVehicleView({
  unit,
  size = 20,
  camera = false,
  dot = false,
  status = false,
  className,
}: ViewProps) {
  const icon = <VehicleIcon kind={unit.icon} color={unit.color} size={size} />;
  if (!camera && !dot && !status)
    return (
      <span aria-hidden className={cn('inline-flex shrink-0', className)}>
        {icon}
      </span>
    );
  const label = [
    status && UNIT_META[unit.status].label,
    (camera || dot) && lineLabel(unit.connected),
  ]
    .filter(Boolean)
    .join(' · ');
  const Sign = status ? SIGN[unit.status] : undefined;
  const road = status && (unit.status === 'moving' || unit.status === 'idle');
  return (
    <span
      role="img"
      title={label}
      aria-label={label}
      className={cn(
        'relative isolate inline-flex shrink-0',
        camera && !dot && !unit.connected && 'opacity-40 grayscale',
        className,
      )}
    >
      {road ? (
        <i
          className="cue cue-road cue-short top-1/2 left-1/2"
          style={{ transform: lieFlat(size / 27, NEAR_SIDE, STILL_PITCH) }}
        >
          <i>
            <i />
          </i>
        </i>
      ) : null}
      {icon}
      {Sign ? <Sign className="absolute -top-0.5 -right-0.5 size-2.5" /> : null}
      {dot ? (
        <Dot
          tone={cameraTone(unit.connected)}
          className="absolute -right-0.5 -bottom-0.5 size-2 ring-2 ring-card"
        />
      ) : null}
    </span>
  );
}, sameView);
