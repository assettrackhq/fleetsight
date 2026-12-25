import type { LngLat, LngLatBounds } from '@maplibre/maplibre-react-native';
import { nearestTurn } from '@/domain/geo';

export type Coordinate = LngLat;
export type Bounds = LngLatBounds;

export interface MarkerProperties {
  id: string;
  colour: string;
  moving: 0 | 1;
  size: number;
}
export type MarkerCollection = GeoJSON.FeatureCollection<GeoJSON.Point, MarkerProperties>;
export type RouteLine = GeoJSON.FeatureCollection<GeoJSON.LineString>;
export type ZoneShapes = GeoJSON.FeatureCollection;

/** An observed point, never a position interpolated between track messages. */
export interface ReplayCursor {
  at: string;
  coordinate: Coordinate;
}

export interface LastPosition {
  at: string;
  coordinate: Coordinate;
}

/** Rendering and non-map fallback states; screens retain presentation of each fallback. */
export type MapStatus =
  | { kind: 'ready' }
  | { kind: 'no-position' }
  | { kind: 'offline'; lastPosition: LastPosition | null }
  | { kind: 'tile-failure'; lastPosition: LastPosition | null };

export interface MapContent {
  markers: MarkerCollection;
  clustered: boolean;
  route: RouteLine | null;
  replayCursor: ReplayCursor | null;
  zones: ZoneShapes;
  status: MapStatus;
}

export function mapBounds(seats: readonly Coordinate[]): Bounds | null {
  const first = seats[0];
  if (!first) return null;
  const anchor = first[0];
  let [west, south, east, north] = [anchor, first[1], anchor, first[1]];
  for (const [lon, lat] of seats) {
    const x = nearestTurn(lon, anchor);
    west = Math.min(west, x);
    east = Math.max(east, x);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return [west, south, east, north];
}

export type MarkerPress =
  | { kind: 'marker'; id: string }
  | { kind: 'cluster'; id: number; coordinate: Coordinate; zoom: number | null }
  | { kind: 'none' };

/** Classifies the native query's first hit without mistaking a cluster for a unit marker. */
export async function resolveMarkerPress(
  coordinate: Coordinate,
  features: readonly GeoJSON.Feature[],
  expansionZoom: (clusterId: number) => Promise<number | undefined>,
): Promise<MarkerPress> {
  const hit = features[0]?.properties;
  if (typeof hit?.cluster_id === 'number') {
    const zoom = await expansionZoom(hit.cluster_id);
    return { kind: 'cluster', id: hit.cluster_id, coordinate, zoom: zoom ?? null };
  }
  if (typeof hit?.id === 'string') return { kind: 'marker', id: hit.id };
  return { kind: 'none' };
}

export interface FitInput {
  ready: boolean;
  seatCount: number;
  refit: boolean;
}
export type FitCommand = 'initial' | 'refit' | null;

/** One automatic fit per loaded map; only an explicit refit or style reset moves it again. */
export function createFitGate() {
  let fitted = false;
  return {
    claim({ ready, seatCount, refit }: FitInput): FitCommand {
      if (!ready || seatCount === 0 || (fitted && !refit)) return null;
      fitted = true;
      return refit ? 'refit' : 'initial';
    },
    reset() {
      fitted = false;
    },
  };
}
