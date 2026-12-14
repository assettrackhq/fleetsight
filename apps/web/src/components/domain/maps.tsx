// The console's one import path for a map. maplibre and its style weigh more than the rest of the
// console together, so the maps arrive on their own, when a screen actually mounts one.

import { lazy, Suspense } from 'react';
import { cn } from '@/lib/cn';
import type { FleetMapProps } from './fleet';
import { MapLoading } from './map-controls';
import type { TrackMapProps } from './track';
import type { ZoneMapProps } from './zone-map';

export type { Dot, Line, LinePoint, Mark } from './track';

const Fleet = lazy(() => import('./fleet').then((m) => ({ default: m.FleetMap })));
const Zone = lazy(() => import('./zone-map').then((m) => ({ default: m.ZoneMap })));
const Track = lazy(() => import('./track').then((m) => ({ default: m.TrackMap })));

/** The same box the map will fill, so the pane does not jump when the chunk lands. */
const Box = ({ className }: { className?: string }) => (
  <div className={cn('relative size-full bg-muted/40', className)}>
    <MapLoading />
  </div>
);

export function FleetMap(props: FleetMapProps) {
  return (
    <Suspense fallback={<Box className={props.className} />}>
      <Fleet {...props} />
    </Suspense>
  );
}

export function TrackMap(props: TrackMapProps) {
  return (
    <Suspense fallback={<Box className={props.className} />}>
      <Track {...props} />
    </Suspense>
  );
}

export function ZoneMap(props: ZoneMapProps) {
  return (
    <Suspense fallback={<Box className={props.className} />}>
      <Zone {...props} />
    </Suspense>
  );
}
