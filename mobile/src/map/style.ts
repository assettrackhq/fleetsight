import type { StyleSpecification } from '@maplibre/maplibre-react-native';
import { BASEMAP, type Mode, PALETTE } from '@/theme/tokens';

export function hostedMapOffline(): boolean {
  return process.env.EXPO_PUBLIC_HOSTED_MAP_OFFLINE === 'true';
}

/** No third-party basemap request in hosted evidence; real app data still draws over this style. */
export function mapStyle(mode: Mode): string | StyleSpecification {
  if (!hostedMapOffline()) return BASEMAP[mode];
  return {
    version: 8,
    sources: {},
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': PALETTE[mode].card } },
    ],
  };
}
