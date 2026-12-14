// The maps on the demo fleet: every unit where it stands over the zones, one unit's day driven,
// and the zone editor. maplibre
// fills its box, so each story gives it a fixed height.

import { UNIT_COLORS, UNIT_ICONS } from '@fleetsight-core/contract';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useRef, useState } from 'react';
import type { UnitColor } from '@/api';
import { MapLoading } from '@/components/domain/map-controls';
import { FleetMap, type Mark, TrackMap, ZoneMap } from '@/components/domain/maps';
import { type VehicleKind, type VehicleLook, vehicle } from '@/components/domain/vehicle';
import { VehicleIcon } from '@/components/domain/vehicle-icon';
import { PAINT } from '@/components/domain/vehicle-paint';
import { centreOf, type Draft, toDraft } from '@/domain/geofence';
import { DAY, units, ymd, zones } from '@/mock/fixtures';
import { withInside } from '@/mock/fixtures/units';
import { trackFor } from '@/mock/query';

const meta: Meta = { title: 'Parts/Maps', parameters: { layout: 'fullscreen' } };
export default meta;

const BOX =
  'relative h-[calc(100vh-2rem)] min-h-[480px] w-full overflow-hidden rounded-xl border border-border';
const day = ymd(DAY);
const track = (id: string) => {
  const unit = units.find((u) => u.id === id);
  return unit ? trackFor(unit, `${day}T00:00:00.000Z`, `${day}T23:59:59.999Z`) : [];
};

type FleetArgs = { selected: string; withTrack: boolean; covered: number };

function FleetDemo({ selected, withTrack, covered }: FleetArgs) {
  const [id, setId] = useState<string | null>(selected || null);
  return (
    <div className={BOX}>
      <FleetMap
        units={units}
        selectedId={id}
        onSelect={setId}
        track={withTrack && id ? track(id) : undefined}
        covered={covered}
        zones={zones.map(withInside)}
        className="absolute inset-0"
      />
    </div>
  );
}

export const Fleet: StoryObj<FleetArgs> = {
  name: 'FleetMap',
  args: { selected: 'v1', withTrack: true, covered: 0 },
  argTypes: {
    selected: { control: 'select', options: ['', ...units.map((u) => u.id)] },
    covered: { control: { type: 'range', min: 0, max: 400, step: 20 } },
  },
  render: (args) => <FleetDemo key={args.selected} {...args} />,
};

type TrackArgs = { unitId: string; marks: boolean; cursor: boolean };

export const Track: StoryObj<TrackArgs> = {
  name: 'TrackMap',
  args: { unitId: 'v1', marks: true, cursor: true },
  argTypes: { unitId: { control: 'select', options: units.map((u) => u.id) } },
  render: ({ unitId, marks, cursor }) => {
    const points = track(unitId);
    const middle = points[Math.floor(points.length / 2)];
    const shown: Mark[] = marks
      ? [
          ...zones
            .slice(0, 2)
            .map((z) => ({ ...centreOf(z.shape), tone: 'info' as const, title: z.name })),
          ...(points[0]
            ? [
                {
                  lat: points[0].position.latitude,
                  lon: points[0].position.longitude,
                  tone: 'success' as const,
                },
              ]
            : []),
          ...(points.at(-1)
            ? [
                {
                  lat: points.at(-1)?.position.latitude ?? 0,
                  lon: points.at(-1)?.position.longitude ?? 0,
                  tone: 'danger' as const,
                },
              ]
            : []),
        ]
      : [];
    return (
      <div className={BOX}>
        <TrackMap
          key={unitId}
          points={points}
          marks={shown}
          cursor={
            cursor && middle
              ? { lat: middle.position.latitude, lon: middle.position.longitude }
              : null
          }
          className="absolute inset-0"
        />
      </div>
    );
  },
};

type ZoneArgs = { zone: string; colour: string };

function ZoneDemo({ zone, colour }: ZoneArgs) {
  const opened = zones.find((z) => z.id === zone);
  const [draft, setDraft] = useState<Draft>(
    opened ? toDraft(opened.shape) : { kind: 'polygon', points: [], radiusM: 0 },
  );
  return (
    <div className={BOX}>
      <ZoneMap
        draft={draft}
        colour={colour}
        zones={zones.filter((z) => z.id !== zone)}
        onChange={setDraft}
        className="absolute inset-0"
      />
    </div>
  );
}

export const Zone: StoryObj<ZoneArgs> = {
  name: 'ZoneMap',
  args: { zone: 'z2', colour: '#7b55c7' },
  argTypes: {
    zone: { control: 'select', options: ['', ...zones.map((z) => z.id)] },
    colour: { control: 'color' },
  },
  render: (args) => <ZoneDemo key={args.zone} {...args} />,
};

export const Loading: StoryObj = {
  name: 'MapLoading',
  render: () => (
    <div className={`${BOX} bg-muted/40`}>
      <MapLoading />
    </div>
  ),
};

type VehicleArgs = {
  kind: VehicleKind;
  heading: number;
  bearing: number;
  pitch: number;
  color: UnitColor;
  enlarge: number;
};

const HEADINGS = [0, 45, 90, 135, 180, 270];

/** A marker element as the fleet map makes it, enlarged with CSS zoom so its pixels show. */
function Marker({ look, enlarge }: { look: VehicleLook; enlarge: number }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.replaceChildren(vehicle(look));
  });
  return <div ref={box} style={{ zoom: enlarge }} />;
}

/** One vehicle under the controls, every kind at six headings below it, then the still icons. */
function VehicleDemo({ kind, color, enlarge, ...rest }: VehicleArgs) {
  const look = { ...rest, kind, body: PAINT[color] };
  return (
    <div className="flex flex-col gap-6 p-4">
      <div className="flex items-end gap-8">
        <Marker look={look} enlarge={enlarge} />
        <Marker look={look} enlarge={1} />
      </div>
      {UNIT_ICONS.map((k) => (
        <div key={k} className="flex flex-wrap items-end gap-4">
          <code className="w-24 shrink-0 text-caption text-muted-foreground">{k}</code>
          {HEADINGS.map((heading) => (
            <Marker
              key={heading}
              look={{ ...look, kind: k, body: PAINT[color], heading }}
              enlarge={enlarge / 2}
            />
          ))}
        </div>
      ))}
      <div className="flex flex-wrap items-end gap-4">
        {UNIT_ICONS.map((k) => (
          <VehicleIcon key={k} kind={k} color={color} />
        ))}
      </div>
    </div>
  );
}

export const Vehicle: StoryObj<VehicleArgs> = {
  name: 'Vehicles',
  parameters: { layout: 'padded' },
  args: {
    kind: 'van',
    heading: 45,
    bearing: 0,
    pitch: 0,
    color: 'blue',
    enlarge: 6,
  },
  argTypes: {
    kind: { control: 'select', options: UNIT_ICONS },
    heading: { control: { type: 'range', min: 0, max: 359, step: 1 } },
    bearing: { control: { type: 'range', min: -180, max: 180, step: 1 } },
    pitch: { control: { type: 'range', min: 0, max: 60, step: 1 } },
    color: { control: 'select', options: UNIT_COLORS },
    enlarge: { control: { type: 'range', min: 1, max: 12, step: 1 } },
  },
  render: (args) => <VehicleDemo {...args} />,
};
