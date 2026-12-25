// The buttons a map platform puts in its bottom-right corner: the zoom pair, north when the map
// has been turned off it, the frame that puts back whatever the map is about, and its layers.

import type { Map as GlMap } from 'maplibre-gl';
import { useEffect, useState } from 'react';
import { Compass, Layers, Loader2, Maximize2, Minus, Plus } from '@/components/icons';
import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import type { Hotspots } from './hotspot-layer';
import { MapViewMenu } from './map-view-menu';

/** Under this, a map is a thumbnail in a card and the buttons would cover what it shows. */
const SMALLEST = 220;

/** Under this much open map beside the panels, the buttons would sit on them instead. */
const SMALLEST_FREE = 72;

/** The buttons hide on a thumbnail, so the size is watched rather than read once. */
function useRoom(map: GlMap | null, covered: number): boolean {
  const [room, setRoom] = useState(true);
  useEffect(() => {
    if (!map) return;
    const read = () => {
      const canvas = map.getCanvas();
      // What --map-foot lifts the buttons by, in pixels.
      const corner = map.getContainer().querySelector('.maplibregl-ctrl-bottom-right');
      const foot = corner ? Number.parseFloat(getComputedStyle(corner).paddingBottom) : 0;
      setRoom(
        canvas.clientWidth >= SMALLEST &&
          canvas.clientHeight - foot >= SMALLEST &&
          canvas.clientWidth - covered >= SMALLEST_FREE,
      );
    };
    read();
    map.on('resize', read);
    return () => void map.off('resize', read);
  }, [map, covered]);
  return room;
}

/** Rotation alone redraws this, so north is offered only once the map is off it. */
function useBearing(map: GlMap | null): number {
  const [bearing, setBearing] = useState(0);
  useEffect(() => {
    if (!map) return;
    const read = () => setBearing(map.getBearing());
    read();
    map.on('rotate', read);
    return () => void map.off('rotate', read);
  }, [map]);
  return bearing;
}

function Ctrl({ label, className, ...props }: ButtonProps & { label: string }) {
  return (
    <Button
      variant="outline"
      size="icon"
      aria-label={label}
      title={label}
      className={cn('pointer-events-auto shadow-pop [&_svg]:size-4', className)}
      {...props}
    />
  );
}

/** The map's place while it loads, or, with `failed`, where the browser could not draw it. */
export function MapLoading({ failed = false }: { failed?: boolean }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute inset-0 flex items-center justify-center text-label text-muted-foreground"
    >
      <span className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 shadow-pop">
        {failed ? null : <Loader2 className="size-3.5 animate-spin" />}
        {failed ? m.parts_text_map_unavailable() : m.parts_text_loading_map()}
      </span>
    </div>
  );
}

export function MapControls({
  map,
  onFit,
  fitLabel = m.parts_tip_fit_to_view(),
  covered = 0,
  zones = false,
  hotspots,
}: {
  map: GlMap | null;
  /** The map draws zones: the layers menu offers to hide them. */
  zones?: boolean;
  hotspots?: Pick<Hotspots, 'on' | 'toggle'>;
  /** Puts the map back on what it is about; without one the button is not drawn. */
  onFit?: () => void;
  fitLabel?: string;
  /** Pixels at the left edge that panels float over; the buttons stay in the map left clear. */
  covered?: number;
}) {
  const bearing = useBearing(map);
  const room = useRoom(map, covered);
  if (!map || !room) return null;
  return (
    <div className="pointer-events-none absolute right-2.5 bottom-[calc(2.375rem+var(--map-foot,0px))] flex flex-col items-end gap-1.5">
      {bearing === 0 ? null : (
        <Ctrl label={m.parts_tip_face_north()} onClick={() => map.resetNorth({ duration: 300 })}>
          <Compass style={{ rotate: `${-bearing}deg` }} />
        </Ctrl>
      )}
      <MapViewMenu
        map={map}
        zones={zones}
        hotspots={hotspots}
        trigger={
          <Ctrl label={m.parts_tip_map_view()}>
            <Layers />
          </Ctrl>
        }
      />
      {onFit ? (
        <Ctrl label={fitLabel} onClick={onFit}>
          <Maximize2 />
        </Ctrl>
      ) : null}
      <div className="flex flex-col">
        <Ctrl
          label={m.common_button_zoom_in()}
          className="rounded-b-none"
          onClick={() => map.zoomIn()}
        >
          <Plus />
        </Ctrl>
        <Ctrl
          label={m.common_button_zoom_out()}
          className="-mt-px rounded-t-none"
          onClick={() => map.zoomOut()}
        >
          <Minus />
        </Ctrl>
      </div>
    </div>
  );
}
