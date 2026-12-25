// One map, the camera it starts with, and the one button that gives the camera back.
import {
  Camera,
  type CameraRef,
  type LngLat,
  type LngLatBounds,
  Map as MapLibre,
  type MapRef,
} from '@maplibre/maplibre-react-native';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';
import { LIMITS } from '@/config/limits';
import { LIFT, SPACE, TOUCH, useTheme } from '@/theme';
import { Glass, Icon, Tap } from '@/ui';
import { mapStyle } from './style';

/** Gothenburg, where the install this app was built against keeps its yard. */
const START: LngLat = [12.0, 57.7];

const bounds = (seats: LngLat[]): LngLatBounds | null => {
  const first = seats[0];
  if (!first) return null;
  let [west, south, east, north] = [first[0], first[1], first[0], first[1]];
  for (const [lon, lat] of seats) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return [west, south, east, north];
};

export interface FrameProps {
  children?: ReactNode;
  /** Where everything drawn is. The first non-empty set frames the map; after that it is ignored. */
  seats?: LngLat[];
  /** Refitting on a new set, which a freshly asked-for track wants and the fleet does not. */
  refit?: boolean;
  fitLabel?: string;
  /** Where the finger landed, on screen for a hit test and on the earth for a place. */
  onPress?: (press: { point: [number, number]; lngLat: LngLat }) => void;
  mapRef?: React.Ref<MapRef>;
  /** For a caller that moves the camera itself, as the fleet does to open a cluster. */
  cameraRef?: React.RefObject<CameraRef | null>;
  style?: StyleProp<ViewStyle>;
}

export function Frame({
  children,
  seats = [],
  refit = false,
  fitLabel = 'Fit the map',
  onPress,
  mapRef,
  cameraRef,
  style,
}: FrameProps) {
  const { mode } = useTheme();
  const own = useRef<CameraRef>(null);
  const camera = cameraRef ?? own;
  const fitted = useRef(false);
  // A camera command sent before the map has finished loading is dropped, not queued, so the
  // first fit waits for the map to say it is up.
  const [ready, setReady] = useState(false);

  const fit = (duration = 0) => {
    const box = bounds(seats);
    if (!box) return;
    const [west, south, east, north] = box;
    // fitBounds has no ceiling of its own, and one yard's worth of places is a span of nearly
    // nothing: fitting it lands at the deepest zoom there is, under a roof instead of over it.
    if (east - west < LIMITS.fitMinSpanDeg && north - south < LIMITS.fitMinSpanDeg) {
      camera.current?.easeTo({
        center: [(west + east) / 2, (south + north) / 2],
        zoom: LIMITS.fitMaxZoom,
        duration,
      });
      return;
    }
    camera.current?.fitBounds(box, {
      padding: { top: SPACE.xxl, right: SPACE.xl, bottom: SPACE.xxl, left: SPACE.xl },
      duration,
    });
  };

  // Fit once. After that the camera belongs to whoever last moved it, which a poll must not undo.
  // biome-ignore lint/correctness/useExhaustiveDependencies: fit() reads the seats it is given
  useEffect(() => {
    if (!ready) return;
    if (seats.length === 0) return;
    if (fitted.current && !refit) return;
    fitted.current = true;
    fit(refit ? 400 : 0);
  }, [seats, refit, ready]);

  // A basemap swapped under a loaded map is not picked up, and the layers drawn on the old one
  // would be lost with it: the view is rebuilt for the other mode instead, and fits again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the mode is what this effect reacts to
  useEffect(() => {
    fitted.current = false;
    setReady(false);
  }, [mode]);

  return (
    <View style={[{ flex: 1 }, style]}>
      <MapLibre
        key={mode}
        ref={mapRef}
        mapStyle={mapStyle(mode)}
        logo={false}
        compass={false}
        scaleBar={false}
        // The tiles stay attributed, as their terms ask; the button moves to the opposite corner,
        // because the one it starts in is where this frame puts its own.
        attributionPosition={{ bottom: SPACE.md, left: SPACE.md }}
        onDidFinishLoadingMap={() => setReady(true)}
        onPress={(event) => onPress?.(event.nativeEvent)}
        style={{ flex: 1 }}
      >
        <Camera ref={camera} initialViewState={{ center: START, zoom: 9 }} />
        {children}
      </MapLibre>
      <Tap
        onPress={() => fit(400)}
        label={fitLabel}
        style={{ position: 'absolute', right: SPACE.md, bottom: SPACE.md, ...LIFT }}
      >
        <Glass
          radius={TOUCH / 2}
          style={{ width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="arrow.up.left.and.arrow.down.right" size={18} tone="accent" />
        </Glass>
      </Tap>
    </View>
  );
}
