// The layers button: which basemap the maps draw on, whether buildings stand up, the zones and
// the event hotspots.

import * as Popover from '@radix-ui/react-popover';
import type { Map as GlMap } from 'maplibre-gl';
import type { ReactNode } from 'react';
import { Check } from '@/components/icons';
import { useLayer } from '@/components/ui/field/shared';
import { MENU_ROW, MenuCheck } from '@/components/ui/menu';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import type { Hotspots } from './hotspot-layer';
import { setBuildings, setView, setZones, useMapLook, VIEWS, type View } from './map-views';

const LABEL: Record<View, () => string> = {
  plain: m.parts_menu_map_plain,
  roads: m.parts_menu_map_roads,
};

export function MapViewMenu({
  map,
  trigger,
  zones = false,
  hotspots,
}: {
  map: GlMap;
  trigger: ReactNode;
  /** The map draws zones, so the menu offers to hide them. */
  zones?: boolean;
  /** The screen can draw where events cluster, so the menu offers it. */
  hotspots?: Pick<Hotspots, 'on' | 'toggle'>;
}) {
  const layer = useLayer();
  const look = useMapLook();
  return (
    <Popover.Root>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal container={layer}>
        <Popover.Content
          side="left"
          align="start"
          sideOffset={6}
          className="z-50 w-44 rounded-md border border-border bg-card p-1 shadow-pop"
        >
          <div>
            {VIEWS.map((view) => {
              const on = look.view === view;
              return (
                <button
                  type="button"
                  aria-pressed={on}
                  key={view}
                  onClick={() => setView(view)}
                  className={cn(MENU_ROW, on && 'font-medium')}
                >
                  <Check className={cn('text-accent', !on && 'invisible')} />
                  {LABEL[view]()}
                </button>
              );
            })}
          </div>
          <div className="my-1 h-px bg-border" />
          <MenuCheck
            checked={look.buildings}
            onChange={(on) => setBuildings(map, on)}
            label={m.parts_menu_map_buildings()}
          />
          {zones ? (
            <MenuCheck checked={look.zones} onChange={setZones} label={m.parts_menu_map_zones()} />
          ) : null}
          {hotspots ? (
            <MenuCheck
              checked={hotspots.on}
              onChange={hotspots.toggle}
              label={m.parts_menu_map_hotspots()}
            />
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
