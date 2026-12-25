import { forwardRef, type ReactNode, useEffect, useImperativeHandle } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Zone } from '@/api/schema';
import { ZoneMap } from './zones';

const probe = vi.hoisted(() => ({
  fail: true,
  heights: [] as number[],
  commands: [] as string[],
}));
const FALLBACK_TEXT = 'The map is unavailable. The shape is still described below.';
const MAP_MARKER = 'map-ready';

vi.mock('@maplibre/maplibre-react-native', () => ({
  Map: ({
    onDidFinishLoadingMap,
    onDidFailLoadingMap,
    children,
  }: {
    onDidFinishLoadingMap?: (event: object) => void;
    onDidFailLoadingMap?: (event: object) => void;
    children?: ReactNode;
  }) => {
    useEffect(() => {
      if (probe.fail) onDidFailLoadingMap?.({});
      else onDidFinishLoadingMap?.({});
    }, [onDidFinishLoadingMap, onDidFailLoadingMap]);
    return (
      <div>
        {MAP_MARKER}
        {children}
      </div>
    );
  },
  Camera: forwardRef((_props, ref) => {
    useImperativeHandle(
      ref,
      () => ({
        easeTo: () => probe.commands.push('ease'),
        fitBounds: () => probe.commands.push('fit'),
      }),
      [],
    );
    return <div />;
  }),
  GeoJSONSource: ({ data, children }: { data?: unknown; children?: ReactNode }) => (
    <div data-source={JSON.stringify(data)}>{children}</div>
  ),
  Layer: () => null,
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { hairlineWidth: 0.5 },
}));
vi.mock('@/theme', () => ({
  LIFT: {},
  GUTTER: 16,
  RADIUS: { lg: 12 },
  SPACE: { md: 4, xl: 8, xxl: 12 },
  TOUCH: 44,
  useTheme: () => ({
    mode: 'light',
    c: { card: '#ffffff', accent: '#007aff', success: '#34c759', danger: '#ff3b30' },
  }),
}));
vi.mock('@/ui', () => ({
  Frame: ({ height, children }: { height: number; children?: ReactNode }) => {
    probe.heights.push(height);
    return <div data-frame-height={height}>{children}</div>;
  },
  Glass: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Tap: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Icon: () => null,
}));

const zone: Zone = {
  id: 'fixture-yard',
  name: 'Depot yard',
  shape: { kind: 'circle', lat: 36.72, lon: -4.52, radiusM: 180 },
  colour: '#007aff',
  description: null,
  unitGroups: [],
  zoneGroups: [],
  unitsInside: 2,
  createdAt: '2026-12-25T06:00:00.000Z',
  updatedAt: '2026-12-25T06:00:00.000Z',
};

const text = (widget: ReactTestRenderer) => JSON.stringify(widget.toJSON());

beforeEach(() => {
  probe.fail = true;
  probe.heights.length = 0;
  probe.commands.length = 0;
});

describe('ZoneMap map unavailability', () => {
  it('shows the caller text equivalent in the bounded section when the native map cannot load', async () => {
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(<ZoneMap zone={zone} fallback={<span>{FALLBACK_TEXT}</span>} />);
    });
    expect(probe.heights).toContain(230);
    expect(text(widget!)).toContain('"data-frame-height":230');
    expect(text(widget!)).toContain('The map is unavailable. The shape is still described below.');
    expect(text(widget!)).not.toContain(MAP_MARKER);
    await act(async () => widget!.unmount());
  });

  it('draws the map in the bounded section when loading succeeds and keeps the fallback out of view', async () => {
    probe.fail = false;
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(<ZoneMap zone={zone} fallback={<span>{FALLBACK_TEXT}</span>} />);
    });
    expect(probe.heights).toContain(230);
    expect(text(widget!)).toContain(MAP_MARKER);
    expect(text(widget!)).not.toContain('The map is unavailable');
    await act(async () => widget!.unmount());
  });
});

describe('ZoneMap camera ownership', () => {
  it('frames the zone once and issues no new camera command for a re-render with the same geometry', async () => {
    probe.fail = false;
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(<ZoneMap zone={zone} fallback={<span>{FALLBACK_TEXT}</span>} />);
    });
    expect(probe.commands).toHaveLength(1);

    // A poll answer with another count or a tick above the map replaces the zone object but not
    // the drawn geometry: the camera stays where the reader left it.
    await act(async () => {
      widget!.update(
        <ZoneMap zone={{ ...zone, unitsInside: 3 }} fallback={<span>{FALLBACK_TEXT}</span>} />,
      );
    });
    await act(async () => {
      widget!.update(
        <ZoneMap
          zone={{ ...zone, shape: { kind: 'circle', lat: 36.72, lon: -4.52, radiusM: 180 } }}
          fallback={<span>{FALLBACK_TEXT}</span>}
        />,
      );
    });
    expect(probe.commands).toHaveLength(1);

    // A rename or recolour without a shape change repaints the layers but keeps the camera.
    await act(async () => {
      widget!.update(
        <ZoneMap
          zone={{ ...zone, name: 'Renamed yard', colour: '#ff3b30' }}
          fallback={<span>{FALLBACK_TEXT}</span>}
        />,
      );
    });
    expect(probe.commands).toHaveLength(1);
    expect(text(widget!)).toContain('Renamed yard');
    expect(text(widget!)).toContain('#ff3b30');

    // A genuinely moved shape does get one new fit.
    await act(async () => {
      widget!.update(
        <ZoneMap
          zone={{ ...zone, shape: { kind: 'circle', lat: 36.72, lon: -4.52, radiusM: 420 } }}
          fallback={<span>{FALLBACK_TEXT}</span>}
        />,
      );
    });
    expect(probe.commands).toHaveLength(2);
    await act(async () => widget!.unmount());
  });
});
