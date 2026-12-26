// One map, the camera it starts with, and the one button that gives the camera back.
import {
  Camera,
  type CameraRef,
  type LngLat,
  Map as MapLibre,
  type MapRef,
} from '@maplibre/maplibre-react-native';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';
import { LIMITS } from '@/config/limits';
import { LIFT, type Mode, SPACE, TOUCH, useTheme } from '@/theme';
import { Glass, Icon, Tap } from '@/ui';
import { createFitGate, mapBounds } from './port';
import { mapStyle } from './style';

/** Gothenburg, where the install this app was built against keeps its yard. */
const START: LngLat = [12.0, 57.7];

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
  /** Shown in the frame when the native map reports it could not load; callers keep their text. */
  fallback?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function Frame(props: FrameProps) {
  const { mode } = useTheme();
  // Keying the map keeps its loading and failure state with one basemap: a mode switch starts a
  // fresh instance rather than resetting state after the new map has already reported.
  return <ModeFrame key={mode} mode={mode} {...props} />;
}

function ModeFrame({
  mode,
  children,
  seats = [],
  refit = false,
  fitLabel = 'Fit the map',
  onPress,
  mapRef,
  cameraRef,
  fallback,
  style,
}: FrameProps & { mode: Mode }) {
  const own = useRef<CameraRef>(null);
  const camera = cameraRef ?? own;
  // A camera command sent before the map has finished loading is dropped, not queued, so the
  // first fit waits for the map to say it is up.
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [fitGate] = useState(createFitGate);

  const requestFit = (duration = 0) => {
    const box = mapBounds(seats);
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: requestFit() reads the seats it is given
  useEffect(() => {
    const command = fitGate.claim({ ready, seatCount: seats.length, refit });
    if (command) requestFit(command === 'refit' ? 400 : 0);
  }, [seats, refit, ready]);

  if (failed && fallback) {
    return (
      <View accessibilityRole="text" style={[{ flex: 1, justifyContent: 'center' }, style]}>
        {fallback}
      </View>
    );
  }

  return (
    <View style={[{ flex: 1 }, style]}>
      <MapLibre
        ref={mapRef}
        mapStyle={mapStyle(mode)}
        logo={false}
        compass={false}
        scaleBar={false}
        // The tiles stay attributed, as their terms ask; the button moves to the opposite corner,
        // because the one it starts in is where this frame puts its own.
        attributionPosition={{ bottom: SPACE.md, left: SPACE.md }}
        onDidFinishLoadingMap={() => setReady(true)}
        onDidFailLoadingMap={() => setFailed(true)}
        onPress={(event) => onPress?.(event.nativeEvent)}
        style={{ flex: 1 }}
      >
        <Camera ref={camera} initialViewState={{ center: START, zoom: 9 }} />
        {children}
      </MapLibre>
      <Tap
        onPress={() => requestFit(400)}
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
